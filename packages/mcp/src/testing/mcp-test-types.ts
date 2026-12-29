import type {
  ClientCapabilities,
  Implementation,
  JsonObject,
  JsonRpcNotification,
  LoggingLevel,
} from '../interfaces/protocol.interface';

/** An app (`app.handle()`), or a server's base URL. */
export type McpTestTarget =
  { handle(input: string | Request, init?: RequestInit): Promise<Response> } | string;

export interface McpTestClientOptions {
  /** `modern` (default): 2026-07-28 requests with a `_meta` envelope. `legacy`: an `initialize` handshake first. */
  era?: 'modern' | 'legacy';
  /** The endpoint's path. Default `/mcp`. */
  path?: string;
  /** Sent on every request, e.g. `{ authorization: 'Bearer ...' }`. */
  headers?: Record<string, string>;
  capabilities?: ClientCapabilities;
  clientInfo?: Implementation;
  /** The revision a legacy client asks for. Default the newest. */
  protocolVersion?: string;
  /** Asks for log notifications at this level (2026-07-28). */
  logLevel?: LoggingLevel;
}

export interface McpTestRequestOptions {
  headers?: Record<string, string>;
  /** Asks for progress notifications with this token. */
  progressToken?: string | number;
}

/** A JSON-RPC error a request was answered with. */
export class McpTestError extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly data: unknown,
    /** The HTTP status of the response. */
    readonly status: number,
  ) {
    super(message);
    this.name = 'McpTestError';
  }
}

/** What a request got: its result, the notifications before it, the HTTP response. */
export interface McpTestResponse<T = JsonObject> {
  result: T;
  notifications: JsonRpcNotification[];
  status: number;
  headers: Headers;
}
