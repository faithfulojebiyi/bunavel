import type { RequestId } from '../interfaces/protocol.interface';
import { errorMessage } from '../protocol/jsonrpc';

/** A JSON-RPC error as an HTTP response. */
export function jsonError(
  status: number,
  code: number,
  message: string,
  id: RequestId | null = null,
  data?: unknown,
): Response {
  return Response.json(errorMessage(id, code, message, data), { status });
}
