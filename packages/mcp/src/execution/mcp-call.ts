import type { RequestScope } from '@bunavel/core';
import type { CallAbort } from '@bunavel/core/internal';
import type { User } from '@bunavel/http';
import type { McpServing } from '../interfaces/mcp-serving.interface';
import type {
  JsonObject,
  JsonRpcNotification,
  LoggingLevel,
  RequestId,
} from '../interfaces/protocol.interface';

/**
 * One JSON-RPC request being served, whatever the transport: what the dispatcher and every
 * McpExecutionContext of the request share.
 * @internal
 */
export interface McpCall {
  readonly serving: McpServing;
  readonly id: RequestId;
  readonly method: string;
  readonly params: JsonObject;
  /** Aborts when the client cancels the request (HTTP: closes the stream; stdio: notifications/cancelled). */
  readonly signal: AbortSignal;
  /** The level the client asked log notifications at (2026-07-28 `_meta`), if any. */
  readonly logLevel: LoggingLevel | undefined;
  /** Sends a notification related to this request, before its response. */
  notify(message: JsonRpcNotification): void;
  /** Request-scoped providers' instances: the HTTP Context's scope, or one of its own over stdio. */
  scope: RequestScope | undefined;
  /** Over stdio: what work an abort left running is held on, so the scope waits for it. */
  holder?: CallAbort | undefined;
  /** Over stdio, where no HTTP Context holds them. */
  user: User | undefined;
  state: Map<unknown, unknown> | undefined;
}
