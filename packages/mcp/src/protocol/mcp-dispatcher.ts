import { inject } from '@bunavel/core';
import { appLogger } from '@bunavel/core/internal';
import { type Context, HttpException } from '@bunavel/http';
import { GlobalEnhancers } from '@bunavel/http/internal';
import type { McpCall } from '../execution/mcp-call';
import type { McpServing } from '../interfaces/mcp-serving.interface';
import type {
  CacheHint,
  Implementation,
  JsonObject,
  ServerCapabilities,
} from '../interfaces/protocol.interface';
import {
  LEGACY_VERSIONS,
  META,
  MCP_OPTIONS,
  MODERN_VERSIONS,
  STDERR_LOGGER,
} from '../mcp.constants';
import { McpRegistry } from '../mcp-registry';
import { filteredView, fullView, type McpView } from '../registry/mcp-view';
import { ErrorCode } from './error-codes';
import { callTool } from './handlers/call-tool';
import { complete } from './handlers/complete';
import { CACHE_HINT, type DispatchDeps } from './handlers/dispatch-deps';
import { getPrompt } from './handlers/get-prompt';
import { readResource } from './handlers/read-resource';
import { McpError, serverClosing } from './mcp-error';
import { paginate } from './paginate';
import { causedByAbort, SERVER_CLOSING, settledUnlessAborted } from '../utils/settled-within';

const CACHEABLE = new Set([
  'server/discover',
  'tools/list',
  'prompts/list',
  'resources/list',
  'resources/templates/list',
  'resources/read',
]);
const INPUT_REQUIRED_METHODS = new Set(['tools/call', 'resources/read', 'prompts/get']);

/**
 * Answers MCP requests from the registry's primitives, whatever the transport: the
 * transports classify, check and frame; this picks the method and builds its result.
 * @internal
 */
export class McpDispatcher {
  private readonly registry = inject(McpRegistry);
  private readonly options = inject(MCP_OPTIONS);
  private readonly globals = inject(GlobalEnhancers);
  // stdout may carry the stdio protocol: the fallback writes to stderr and drops debug lines.
  private readonly logger = appLogger('McpModule', STDERR_LOGGER);
  private _serverInfo: Implementation | undefined;

  get serverInfo(): Implementation {
    const { name, version, title, description, websiteUrl, icons } = this.options;

    return (this._serverInfo ??= {
      name,
      version,
      ...(title !== undefined && { title }),
      ...(description !== undefined && { description }),
      ...(websiteUrl !== undefined && { websiteUrl }),
      ...(icons !== undefined && { icons }),
    } as Implementation);
  }

  /** What the server offers: only the kinds it has primitives of. */
  capabilities(serving: Pick<McpServing, 'era' | 'transport'>): ServerCapabilities {
    const registry = this.registry;
    // Subscriptions need a stream to notify on: 2025-era HTTP requests are answered one by
    // one, with none. listChanged is advertised anyway, as other servers do: harmless.
    const subscribe = serving.era === 'modern' || serving.transport === 'stdio';
    const caps: ServerCapabilities = {};

    if (registry.tools.length > 0) caps.tools = { listChanged: true };

    if (registry.resources.length > 0 || registry.resourceTemplates.length > 0)
      caps.resources = subscribe ? { listChanged: true, subscribe: true } : { listChanged: true };

    if (registry.prompts.length > 0) caps.prompts = { listChanged: true };

    if (registry.completions) caps.completions = {};

    return caps;
  }

  /** The primitives `serving` is served: the `filter` option's pick, or all. */
  async view(serving: McpServing): Promise<McpView> {
    const filter = this.options.filter;

    return filter ? filteredView(this.registry, filter, serving) : fullView(this.registry);
  }

  /**
   * Reports an unexpected error a request raised: to the application's `onUnhandledError`
   * when it came over HTTP, else to the log; a cancelled call's error is only a debug line.
   */
  report = (error: unknown, http?: Context, cancelled = false): void => {
    if (cancelled) this.logger.debug('MCP request cancelled', error);
    else if (http && !(error instanceof HttpException)) this.globals.onUnhandled(error, http);
    else this.logger.error('MCP request failed', error);
  };

  private deps(call: McpCall): DispatchDeps {
    const http = call.serving.http;

    return {
      // A cancelled call's abort or timeout is expected: logged, not an unhandled error. A real
      // failure of a cancelled call is reported as any other.
      report: (error) =>
        this.report(error, http, call.signal.aborted && causedByAbort(error, call.signal.reason)),
      map: (error) => {
        if (!http) return undefined;

        for (const mapper of this.globals.mappers()) {
          try {
            const out = mapper(error, http);

            if (out instanceof HttpException) return out;
          } catch (mapperError) {
            this.report(mapperError, http);
          }
        }

        return undefined;
      },
    };
  }

  /**
   * The result of one request, framed for its era (2026-07-28: `resultType`, cache hints,
   * `serverInfo`). Throws an McpError for an error response.
   */
  async handle(call: McpCall, view?: McpView): Promise<JsonObject> {
    const result = await this.dispatch(call, view ?? (await this.viewUnlessAborted(call)));

    return call.serving.era === 'modern' ? this.frameModern(call.method, result) : result;
  }

  /** The call's view; a cancel or the server's close doesn't wait for a slow `filter`. */
  private viewUnlessAborted(call: McpCall): Promise<McpView> {
    return this.unlessAborted(() => this.view(call.serving), call);
  }

  /** `work`, unless the call is cancelled first (the server's close as serverClosing()). */
  private async unlessAborted<T>(start: () => T | Promise<T>, call: McpCall): Promise<T> {
    try {
      // A late failure the cancel didn't cause is reported as the call's (HTTP: onUnhandledError).
      const late = (error: unknown) => {
        if (!causedByAbort(error, call.signal.reason)) this.report(error, call.serving.http);
      };

      return await settledUnlessAborted(start, call.signal, late);
    } catch (error) {
      throw error === SERVER_CLOSING ? serverClosing() : error;
    }
  }

  private async dispatch(call: McpCall, view: McpView): Promise<JsonObject> {
    const { method, params, serving } = call;
    const modern = serving.era === 'modern';
    const caps = this.capabilities(serving);
    const pageSize = this.options.pageSize;

    const list = <T extends { definition: JsonObject }>(
      key: string,
      items: readonly T[],
      legacy?: (e: T) => JsonObject,
    ) => {
      const { page, nextCursor } = paginate(items, params.cursor, pageSize);

      return {
        [key]: page.map((e) => (legacy && !modern ? legacy(e) : e.definition)),
        ...(nextCursor !== undefined && { nextCursor }),
      };
    };

    switch (method) {
      case 'server/discover':
        if (!modern) break;

        return {
          supportedVersions: [...MODERN_VERSIONS],
          capabilities: caps,
          ...(await this.instructions(call)),
        };

      case 'initialize': {
        if (modern) break;

        const requested = params.protocolVersion;

        return {
          protocolVersion:
            typeof requested === 'string' && LEGACY_VERSIONS.includes(requested)
              ? requested
              : LEGACY_VERSIONS[0]!,
          capabilities: caps,
          serverInfo: this.serverInfo,
          ...(await this.instructions(call)),
        };
      }

      case 'ping':
        if (modern) break;

        return {};

      case 'tools/list':
        if (!caps.tools) break;

        return list('tools', view.tools, (e) => e.legacyDefinition);

      case 'tools/call':
        if (!caps.tools) break;

        return callTool(this.deps(call), call, view);

      case 'resources/list':
        if (!caps.resources) break;

        return list('resources', view.resources);

      case 'resources/templates/list':
        if (!caps.resources) break;

        return list('resourceTemplates', view.resourceTemplates);

      case 'resources/read':
        if (!caps.resources) break;

        return readResource(this.deps(call), call, view);

      case 'prompts/list':
        if (!caps.prompts) break;

        return list('prompts', view.prompts);

      case 'prompts/get':
        if (!caps.prompts) break;

        return getPrompt(this.deps(call), call, view);

      case 'completion/complete':
        if (!caps.completions) break;

        return complete(this.deps(call), call, view);
    }

    throw new McpError(ErrorCode.MethodNotFound, 'Method not found');
  }

  /** The `instructions` option; a cancel or the server's close doesn't wait for a slow one. */
  private async instructions(call: McpCall): Promise<{ instructions?: string }> {
    const option = this.options.instructions;
    const text =
      typeof option === 'function'
        ? await this.unlessAborted(() => option(call.serving), call)
        : option;

    return text === undefined ? {} : { instructions: text };
  }

  /** 2026-07-28 framing: `resultType`, cache hints on cacheable results, `serverInfo` in `_meta`. */
  frameModern(method: string, result: JsonObject): JsonObject {
    const type = result.resultType;

    if (type !== undefined && type !== 'complete' && !INPUT_REQUIRED_METHODS.has(method))
      throw new McpError(
        ErrorCode.InternalError,
        `results of ${method} only support resultType 'complete'`,
      );

    const out: JsonObject =
      type === undefined ? { ...result, resultType: 'complete' } : { ...result };

    if (out.resultType === 'complete' && CACHEABLE.has(method)) {
      const hint = (result as { [CACHE_HINT]?: CacheHint })[CACHE_HINT];
      const fallback = this.options.cache;

      out.ttlMs ??= hint?.ttlMs ?? fallback?.ttlMs ?? 0;
      out.cacheScope ??= hint?.cacheScope ?? fallback?.cacheScope ?? 'private';
    }

    const meta = out._meta;

    if (meta === undefined) out._meta = { [META.serverInfo]: this.serverInfo };
    else if (
      typeof meta === 'object' &&
      meta !== null &&
      !Array.isArray(meta) &&
      !(META.serverInfo in meta)
    )
      out._meta = { ...meta, [META.serverInfo]: this.serverInfo };

    return out;
  }
}
