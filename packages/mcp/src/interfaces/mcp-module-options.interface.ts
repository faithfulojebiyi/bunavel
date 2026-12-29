import type { McpPrimitives } from '../registry/mcp-entries';
import type { McpAuthOptions } from './mcp-auth-options.interface';
import type { McpSchemaConverter } from './mcp-schema.interface';
import type { McpServing } from './mcp-serving.interface';
import type { CacheHint, Icon } from './protocol.interface';

/** How the Streamable HTTP endpoint serves requests. */
export interface McpHttpOptions {
  /**
   * 2025-era clients (an `initialize` handshake, no per-request `_meta`): `'stateless'`
   * (default) answers each of their requests on its own, from the same primitives; `'reject'`
   * makes the endpoint 2026-07-28 only.
   */
  legacy?: 'stateless' | 'reject';
  /**
   * `'auto'` (default) answers with a JSON body, upgraded to an SSE stream once the method
   * sends something before its result (progress); `'sse'` always streams; `'json'` never does
   * and drops progress notifications. `subscriptions/listen` always streams.
   */
  responseMode?: 'auto' | 'json' | 'sse';
  /**
   * Hostnames (port-agnostic) the `Host` header must name, e.g. `['localhost', '127.0.0.1']`;
   * others get 403. Stops DNS rebinding against a server bound to localhost. Off unless set.
   */
  allowedHosts?: string[];
  /**
   * Hostnames a request's `Origin` header must name when it has one; others get 403.
   * Requests without an Origin (every client outside a browser) pass. Default `localhost`,
   * `127.0.0.1` and `[::1]`; `false` turns the check off.
   */
  allowedOrigins?: string[] | false;
  /** Largest request body read, in bytes. Default 4 MiB. */
  maxBodySize?: number;
  /** SSE comment keep-alive interval on long-lived streams, in ms. Default 15000; 0 turns it off. */
  keepAliveMs?: number;
  /** Most `subscriptions/listen` streams open at once. Default 1024. */
  maxSubscriptions?: number;
  /** Most messages in one 2025-03-26 JSON-RPC batch; larger batches get 400. Default 32. */
  maxBatchSize?: number;
}

/** `forRoot()`'s options, and what the `forRootAsync()` factory returns. */
export interface McpModuleOptions {
  /** The server's name, reported to clients (`serverInfo.name`). */
  name: string;
  /** The server's version (`serverInfo.version`). */
  version: string;
  title?: string;
  description?: string;
  websiteUrl?: string;
  icons?: Icon[];
  /**
   * Instructions for the model on using the server. A function picks them per request, e.g.
   * to describe only what a token can reach; `undefined` sends none.
   */
  instructions?:
    string | ((serving: McpServing) => string | undefined | Promise<string | undefined>);
  /**
   * Path of the Streamable HTTP endpoint. Default `/mcp`. `false` serves no HTTP endpoint
   * (a stdio-only app).
   */
  path?: string | false;
  /**
   * Picks the primitives one request is served (all of them without it): one left out is
   * neither listed nor callable there. It receives every primitive and returns subsets; a
   * kind it leaves out keeps all of its kind. For feature flags, tenants, or tokens whose
   * scopes should hide tools rather than challenge for them.
   */
  filter?: (
    primitives: McpPrimitives,
    serving: McpServing,
  ) => Partial<McpPrimitives> | Promise<Partial<McpPrimitives>>;
  /** Default caching hints for cacheable results (2026-07-28). Default `{ ttlMs: 0, cacheScope: 'private' }`. */
  cache?: CacheHint;
  /** Splits list results into pages of this many items, with a `nextCursor`. Default: no pages. */
  pageSize?: number;
  /**
   * Signs `requestState` (multi round-trip requests) with HMAC-SHA256, so `ctx.inputRequired()`
   * state comes back untampered. A string of at least 32 characters, or bytes. Without it,
   * state is sent unsigned and `ctx.requestState()` refuses to read it.
   */
  requestStateSecret?: string | Uint8Array;
  /** How long signed request state stays valid, in seconds. Default 600. */
  requestStateTtl?: number;
  http?: McpHttpOptions;
  /** OAuth for the HTTP endpoint. Without it, the endpoint accepts what its route lets through. */
  auth?: McpAuthOptions;
  /** JSON Schema for Standard Schemas without `~standard.jsonSchema`. */
  schemaConverter?: McpSchemaConverter;
}
