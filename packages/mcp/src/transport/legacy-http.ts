import { RequestScope } from '@bunavel/core';
import type { Context } from '@bunavel/http';
import type { AuthInfo } from '../interfaces/auth-info.interface';
import type { McpServing } from '../interfaces/mcp-serving.interface';
import type {
  ClientCapabilities,
  Implementation,
  JsonObject,
  JsonRpcRequest,
} from '../interfaces/protocol.interface';
import {
  DEFAULT_LEGACY_VERSION,
  DEFAULT_MAX_BATCH_SIZE,
  LEGACY_VERSIONS,
  MODERN_VERSIONS,
} from '../mcp.constants';
import type { LegacyRoute } from '../protocol/classify';
import { ErrorCode } from '../protocol/error-codes';
import { jsonText } from '../protocol/json-text';
import { idOf, isPlainObject, isRequest } from '../protocol/jsonrpc';
import type { McpHttpHandler } from './http-handler';
import { jsonError } from './json-error';
import { accepts } from './read-body';
import { createCall, respond, viewOrFail } from './run-call';
import type { McpView } from '../registry/mcp-view';
import { scopesFor } from './scopes-for';
import { noIdleTimeout } from './sse-writer';

/** The answer of a 2026-07-28-only endpoint (`legacy: 'reject'`) to a 2025-era message. */
function strict(route: LegacyRoute, body: unknown): Response {
  switch (route.reason) {
    case 'batch':
      return jsonError(
        400,
        ErrorCode.InvalidRequest,
        'Bad Request: JSON-RPC batches are not supported by this endpoint',
      );
    case 'response':
      return jsonError(
        400,
        ErrorCode.InvalidRequest,
        'Bad Request: JSON-RPC responses cannot be posted to this endpoint',
      );
    case 'notification':
      return new Response(null, { status: 202 });

    default: {
      const requested = route.requestedVersion;
      const supported = [...MODERN_VERSIONS];

      return requested === undefined
        ? jsonError(
            400,
            ErrorCode.UnsupportedProtocolVersion,
            'Unsupported protocol version: the request did not name a protocol version',
            idOf(body),
            { supported },
          )
        : jsonError(
            400,
            ErrorCode.UnsupportedProtocolVersion,
            `Unsupported protocol version: ${requested}`,
            idOf(body),
            {
              supported,
              requested,
            },
          );
    }
  }
}

function servingOf(
  http: Context,
  request: JsonRpcRequest,
  authInfo: AuthInfo | undefined,
): McpServing {
  const header = http.req.headers.get('mcp-protocol-version')?.trim();
  const params = request.params ?? {};
  let protocolVersion = header ?? DEFAULT_LEGACY_VERSION;
  let clientCapabilities: ClientCapabilities = {};
  let clientInfo: Implementation | undefined;

  if (request.method === 'initialize') {
    const asked = params.protocolVersion;

    protocolVersion =
      typeof asked === 'string' && LEGACY_VERSIONS.includes(asked) ? asked : LEGACY_VERSIONS[0]!;

    if (isPlainObject(params.capabilities))
      clientCapabilities = params.capabilities as ClientCapabilities;

    if (isPlainObject(params.clientInfo))
      clientInfo = params.clientInfo as unknown as Implementation;
  }

  return {
    era: 'legacy',
    transport: 'http',
    protocolVersion,
    ...(authInfo && { authInfo }),
    http,
    clientCapabilities,
    ...(clientInfo && { clientInfo }),
  };
}

/**
 * A 2025-era message: each request answered on its own, from the same primitives, with no
 * session (`initialize` is answered, and every later request stands alone).
 */
export async function serveLegacy(
  handler: McpHttpHandler,
  http: Context,
  route: LegacyRoute,
  body: unknown,
  authInfo: AuthInfo | undefined,
): Promise<Response> {
  if (handler.options.http?.legacy === 'reject') return strict(route, body);

  const req = http.req;
  const accept = req.headers.get('accept');

  if (!accepts(accept, 'application/json') || !accepts(accept, 'text/event-stream'))
    return jsonError(
      406,
      ErrorCode.ConnectionClosed,
      'Not Acceptable: Client must accept both application/json and text/event-stream',
    );

  const messages = Array.isArray(body) ? body : [body];
  const maxBatch = handler.options.http?.maxBatchSize ?? DEFAULT_MAX_BATCH_SIZE;

  if (Array.isArray(body) && messages.length > maxBatch)
    return jsonError(
      400,
      ErrorCode.InvalidRequest,
      `Bad Request: a batch may hold at most ${maxBatch} messages`,
    );

  const requests = messages.filter(isRequest);
  const header = req.headers.get('mcp-protocol-version')?.trim();

  // Only a lone `initialize` may carry a version it is about to negotiate.
  const negotiating = !Array.isArray(body) && requests[0]?.method === 'initialize';

  if (header !== undefined && !negotiating && !LEGACY_VERSIONS.includes(header))
    return jsonError(
      400,
      ErrorCode.ConnectionClosed,
      `Bad Request: Unsupported protocol version: ${header} (supported versions: ${LEGACY_VERSIONS.join(', ')})`,
    );

  // Notifications and responses alone: nothing to answer (a session-less server has no
  // request of its own a response could answer).
  if (requests.length === 0) return new Response(null, { status: 202 });

  // Each request's view, worked out once: for its scope check and for its call.
  const prepared: Array<{ request: JsonRpcRequest; serving: McpServing; view: McpView }> = [];

  for (const request of requests) {
    const serving = servingOf(http, request, authInfo);
    const viewed = await viewOrFail(handler.dispatcher, serving, request.id);

    // A batch is answered with an array, every request in it answered with the error.
    if ('error' in viewed)
      return Response.json(
        Array.isArray(body) ? requests.map((r) => ({ ...viewed.error, id: r.id })) : viewed.error,
      );

    const { view } = viewed;

    const challenge = handler.gate.scopeChallenge(authInfo, scopesFor(view, request));

    if (challenge) return challenge;

    prepared.push({ request, serving, view });
  }

  if (!Array.isArray(body)) {
    const { request, serving, view } = prepared[0]!;

    return handler.serveCall(http, serving, request, view);
  }

  // A 2025-03-26 batch: the responses together, as one JSON array, in one request scope.
  const responses: JsonObject[] = [];
  const own =
    handler.registry.scoped && !http._scope ? (http._scope = new RequestScope(http)) : undefined;

  // As a single call's: a slow batch isn't cut off by the server's idle timeout.
  if (handler.mode !== 'json') noIdleTimeout(http);

  try {
    for (const { request, serving, view } of prepared) {
      const call = createCall({
        serving,
        request,
        signal: req.signal,
        notify: () => {},
        scope: http._scope,
      });

      responses.push(await respond(handler.dispatcher, call, view));
    }
  } finally {
    if (own) handler.globals.held.endWhenSettled(http, () => void own.end());
    // Without a scope of its own (and none from scoped middleware, whose own end tracks this
    // JSON answer): close() still waits for work an abort left running.
    else if (!http._scope) handler.globals.held.track(http);
  }

  const texts = responses.map((r) => jsonText(r, (e) => handler.dispatcher.report(e, http))!);

  return new Response(`[${texts.join(',')}]`, { headers: { 'Content-Type': 'application/json' } });
}
