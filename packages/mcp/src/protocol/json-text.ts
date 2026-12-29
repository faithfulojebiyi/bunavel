import type { JsonObject, JsonRpcNotification, RequestId } from '../interfaces/protocol.interface';
import { INTERNAL_ERROR_MESSAGE } from '../mcp.constants';
import { ErrorCode } from './error-codes';
import { errorMessage } from './jsonrpc';

/**
 * A message as JSON text. A response that can't be serialized (a BigInt, a cycle) becomes an
 * Internal error for the same id, so the client still gets an answer; a notification that
 * can't is dropped (undefined). Either way the error goes to `report`.
 */
export function jsonText(
  message: JsonObject | JsonRpcNotification,
  report: (error: unknown) => void,
): string | undefined {
  try {
    return JSON.stringify(message);
  } catch (error) {
    report(error);

    if (!('id' in message)) return undefined;

    return JSON.stringify(
      errorMessage(message.id as RequestId | null, ErrorCode.InternalError, INTERNAL_ERROR_MESSAGE),
    );
  }
}
