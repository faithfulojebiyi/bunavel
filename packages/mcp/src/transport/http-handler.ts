import { inject } from '@bunavel/core';
import type { Context } from '@bunavel/http';
import { GlobalEnhancers } from '@bunavel/http/internal';
import { McpAuthGate } from '../auth/mcp-auth-gate';
import { onTokenExpiry } from '../auth/token-expiry';
import type { AuthInfo } from '../interfaces/auth-info.interface';
import type { McpServing } from '../interfaces/mcp-serving.interface';
import type { JsonObject, JsonRpcRequest, LoggingLevel } from '../interfaces/protocol.interface';
import {
  DEFAULT_KEEP_ALIVE_MS,
  DEFAULT_MAX_BODY_SIZE,
  DEFAULT_MAX_SUBSCRIPTIONS,
  MCP_OPTIONS,
  MODERN_VERSIONS,
} from '../mcp.constants';
import { McpNotifier } from '../mcp-notifier';
import { McpRegistry } from '../mcp-registry';
import {
  checkStandardHeaders,
  classify,
  type McpHeaders,
  type ModernRoute,
  readMcpHeaders,
  type Rejection,
} from '../protocol/classify';
import { readEnvelope } from '../protocol/envelope';
import { ErrorCode } from '../protocol/error-codes';
import { resourceKey } from '../protocol/handlers/read-resource';
import { idOf, metaOf } from '../protocol/jsonrpc';
import { precheck } from './http-prechecks';
import { jsonError } from './json-error';
import {
  honoredSubset,
  INVALID_FILTER,
  openSubscription,
  parseListenFilter,
  subscriptionEnd,
  visibleSubset,
} from '../protocol/listen';
import { McpDispatcher } from '../protocol/mcp-dispatcher';
import type { McpView } from '../registry/mcp-view';
import type { ResponseMode } from './http-exchange';
import { serveLegacy } from './legacy-http';
import { checkParamHeaders } from '../utils/param-headers';
import { readBodyOrError } from './read-body';
import { viewOrFail } from './run-call';
import { serveCall } from './serve-call';
import { scopesFor } from './scopes-for';
import { noIdleTimeout, SseWriter } from './sse-writer';

const rejected = (r: Rejection, body: unknown) =>
  jsonError(r.status, r.code, r.message, idOf(body), r.data);

/**
 * The Streamable HTTP endpoint: one POST per JSON-RPC message, answered with JSON or an SSE
 * stream. 2026-07-28 requests are classified by their `_meta` envelope and checked against
 * the standard headers; 2025-era requests are served statelessly (or refused).
 * @internal
 */
export class McpHttpHandler {
  readonly dispatcher = inject(McpDispatcher);
  readonly registry = inject(McpRegistry);
  readonly gate = inject(McpAuthGate);
  readonly globals = inject(GlobalEnhancers);
  private readonly notifier = inject(McpNotifier);
  readonly options = inject(MCP_OPTIONS);
  private readonly subscriptions = new Set<(graceful: boolean) => void>();
  private closing = false;

  get mode(): ResponseMode {
    return this.options.http?.responseMode ?? 'auto';
  }

  get keepAliveMs(): number {
    return this.options.http?.keepAliveMs ?? DEFAULT_KEEP_ALIVE_MS;
  }

  async handle(http: Context): Promise<Response> {
    const req = http.req;
    const refused = precheck(req, this.options.http);

    if (refused) return refused;

    let authInfo: AuthInfo | undefined;

    if (this.gate.enabled) {
      const out = await this.gate.authenticate(req);

      if ('response' in out) return out.response;

      authInfo = out.authInfo;
    }

    const read = await readBodyOrError(
      req,
      this.options.http?.maxBodySize ?? DEFAULT_MAX_BODY_SIZE,
    );

    if (read instanceof Response) return read;

    const headers = readMcpHeaders(req.headers);
    const route = classify(headers, read.body);

    if (route.kind === 'reject') return rejected(route, read.body);

    if (route.kind === 'legacy') return serveLegacy(this, http, route, read.body, authInfo);

    return this.serveModern(http, headers, route, authInfo);
  }

  private async serveModern(
    http: Context,
    headers: McpHeaders,
    route: ModernRoute,
    authInfo: AuthInfo | undefined,
  ) {
    const { revision, message } = route;

    if (revision === undefined || !MODERN_VERSIONS.includes(revision))
      return jsonError(
        400,
        ErrorCode.UnsupportedProtocolVersion,
        `Unsupported protocol version: ${revision ?? 'unknown'}`,
        idOf(message),
        {
          supported: [...MODERN_VERSIONS],
          requested: revision ?? 'unknown',
        },
      );

    const bad = checkStandardHeaders(headers, route);

    if (bad) return rejected(bad, message);

    // Notifications need no answer; cancellation over HTTP is the client closing its stream.
    if (!route.isRequest) return new Response(null, { status: 202 });

    const request = message as JsonRpcRequest;
    const envelope = readEnvelope(metaOf(request.params)!);
    const serving: McpServing = {
      era: 'modern',
      transport: 'http',
      protocolVersion: revision,
      ...(authInfo && { authInfo }),
      http,
      clientCapabilities: envelope.clientCapabilities,
      ...(envelope.clientInfo && { clientInfo: envelope.clientInfo }),
    };
    const viewed = await viewOrFail(this.dispatcher, serving, request.id);

    if ('error' in viewed) return Response.json(viewed.error);

    const { view } = viewed;

    // Scopes before Mcp-Param-* headers: a token that lacks them gets the step-up challenge, not
    // a header mismatch (the standard headers were checked before the view).
    const challenge = this.gate.scopeChallenge(authInfo, scopesFor(view, request));

    if (challenge) return challenge;

    if (request.method === 'tools/call') {
      const tool =
        typeof request.params?.name === 'string' ? view.tool(request.params.name) : undefined;
      const problem = tool?.paramHeaders.length
        ? checkParamHeaders(tool.paramHeaders, http.req.headers, request.params?.arguments)
        : undefined;

      if (problem)
        return jsonError(
          400,
          ErrorCode.HeaderMismatch,
          `Bad Request: the request headers and body disagree: ${problem}`,
          request.id,
          {
            mismatch: { body: problem },
          },
        );
    }

    if (request.method === 'subscriptions/listen') return this.listen(http, serving, request, view);

    return this.serveCall(http, serving, request, view, envelope.logLevel);
  }

  /** Runs one request in its own call, answered with JSON or SSE. @internal */
  serveCall(
    http: Context,
    serving: McpServing,
    request: JsonRpcRequest,
    view: McpView | undefined,
    logLevel?: LoggingLevel,
  ): Promise<Response> {
    return serveCall(this, http, serving, request, view, logLevel);
  }

  private listen(
    http: Context,
    serving: McpServing,
    request: JsonRpcRequest,
    view: McpView,
  ): Response {
    // Shutting down: the subscription ends at once, with its final result.
    if (this.closing)
      return Response.json(
        subscriptionEnd(request.id, this.dispatcher.serverInfo as unknown as JsonObject),
      );

    if (
      this.subscriptions.size >= (this.options.http?.maxSubscriptions ?? DEFAULT_MAX_SUBSCRIPTIONS)
    )
      return jsonError(200, ErrorCode.InternalError, 'Subscription limit reached', request.id);

    const filter = parseListenFilter(request.params ?? {});

    if (!filter) return jsonError(200, ErrorCode.InvalidParams, INVALID_FILTER, request.id);

    const caps = this.dispatcher.capabilities(serving);
    const honored = visibleSubset(honoredSubset(filter, caps), view, serving.authInfo);
    const req = http.req;

    let off = () => {};

    let stopExpiry = () => {};

    const end = (graceful: boolean) => {
      if (!this.subscriptions.delete(end)) return;

      off();
      stopExpiry();
      req.signal.removeEventListener('abort', cancel);

      if (graceful)
        sse.write(subscriptionEnd(request.id, this.dispatcher.serverInfo as unknown as JsonObject));

      sse.close();
    };

    const cancel = () => end(false);
    const sse = new SseWriter(this.keepAliveMs, cancel);

    sse.dropWhenBacklogged();

    this.subscriptions.add(end);
    noIdleTimeout(http);
    req.signal.addEventListener('abort', cancel, { once: true });
    off = openSubscription(
      request.id,
      honored,
      this.notifier,
      (note) => sse.write(note),
      (uri) => resourceKey(view, uri),
    );
    // The stream lasts no longer than the token that opened it.
    stopExpiry = onTokenExpiry(serving.authInfo, () => end(true));

    // A client that left meanwhile (during auth or the view): its abort event already fired.
    if (req.signal.aborted) cancel();

    return sse.response;
  }

  /** Ends every open subscription with its final result (the app is shutting down). */
  closeAll(): void {
    this.closing = true;

    for (const end of this.subscriptions) end(true);
  }
}
