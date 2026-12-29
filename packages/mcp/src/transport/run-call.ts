import type { RequestScope } from '@bunavel/core';
import type { CallAbort } from '@bunavel/core/internal';
import type { McpCall } from '../execution/mcp-call';
import type { McpServing } from '../interfaces/mcp-serving.interface';
import type {
  JsonObject,
  JsonRpcNotification,
  JsonRpcRequest,
  LoggingLevel,
} from '../interfaces/protocol.interface';
import { INTERNAL_ERROR_MESSAGE } from '../mcp.constants';
import { ErrorCode } from '../protocol/error-codes';
import { errorMessage } from '../protocol/jsonrpc';
import type { McpDispatcher } from '../protocol/mcp-dispatcher';
import { McpError } from '../protocol/mcp-error';
import type { McpView } from '../registry/mcp-view';
import { causedByAbort, settledUnlessAborted } from '../utils/settled-within';

export interface CallInit {
  serving: McpServing;
  request: JsonRpcRequest;
  signal: AbortSignal;
  notify: (message: JsonRpcNotification) => void;
  logLevel?: LoggingLevel | undefined;
  scope?: RequestScope | undefined;
  holder?: CallAbort | undefined;
}

export function createCall(init: CallInit): McpCall {
  return {
    serving: init.serving,
    id: init.request.id,
    method: init.request.method,
    params: init.request.params ?? {},
    signal: init.signal,
    logLevel: init.logLevel,
    notify: init.notify,
    scope: init.scope,
    holder: init.holder,
    user: undefined,
    state: undefined,
  };
}

/** The JSON-RPC response to one call: its result, or the error that answers it. */
export async function respond(
  dispatcher: McpDispatcher,
  call: McpCall,
  view?: McpView,
): Promise<JsonObject> {
  try {
    return { jsonrpc: '2.0', id: call.id, result: await dispatcher.handle(call, view) };
  } catch (error) {
    if (error instanceof McpError)
      return errorMessage(call.id, error.code, error.message, error.data);

    dispatcher.report(
      error,
      call.serving.http,
      call.signal.aborted && causedByAbort(error, call.signal.reason),
    );

    return errorMessage(call.id, ErrorCode.InternalError, INTERNAL_ERROR_MESSAGE);
  }
}

/** The HTTP status of a response message: errors answer in-band (200), save a few the spec names. */
export function statusOf(message: JsonObject, modern: boolean): number {
  const code = (message.error as { code?: number } | undefined)?.code;

  if (!modern || code === undefined) return 200;

  if (code === ErrorCode.MissingRequiredClientCapability) return 400;

  if (code === ErrorCode.MethodNotFound) return 404;

  return 200;
}

/**
 * `serving`'s view, or the JSON-RPC error answering `id` when the `filter` option throws. A
 * client that disconnects meanwhile isn't kept waiting on a slow `filter`.
 */
export async function viewOrFail(
  dispatcher: McpDispatcher,
  serving: McpServing,
  id: JsonRpcRequest['id'],
): Promise<{ view: McpView } | { error: JsonObject }> {
  const gone = serving.http?.req.signal;

  try {
    const viewing = () => dispatcher.view(serving);

    // The filter's own failure after the client left, unless the leaving caused it.
    const late = (error: unknown) => {
      if (!causedByAbort(error, gone?.reason)) dispatcher.report(error, serving.http);
    };

    return { view: await (gone ? settledUnlessAborted(viewing, gone, late) : viewing()) };
  } catch (error) {
    // The client left: nobody reads the answer, and there is no failure to report.
    if (!(gone?.aborted && causedByAbort(error, gone.reason)))
      dispatcher.report(error, serving.http);

    return { error: errorMessage(id, ErrorCode.InternalError, INTERNAL_ERROR_MESSAGE) };
  }
}
