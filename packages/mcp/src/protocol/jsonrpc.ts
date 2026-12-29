import type {
  JsonObject,
  JsonRpcNotification,
  JsonRpcRequest,
  RequestId,
} from '../interfaces/protocol.interface';

export function isPlainObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const isId = (id: unknown): id is RequestId =>
  typeof id === 'string' || (typeof id === 'number' && Number.isInteger(id));

export function isRequest(value: unknown): value is JsonRpcRequest {
  return (
    isPlainObject(value) &&
    value.jsonrpc === '2.0' &&
    typeof value.method === 'string' &&
    isId(value.id) &&
    (value.params === undefined || isPlainObject(value.params))
  );
}

export function isNotification(value: unknown): value is JsonRpcNotification {
  return (
    isPlainObject(value) &&
    value.jsonrpc === '2.0' &&
    typeof value.method === 'string' &&
    !('id' in value) &&
    (value.params === undefined || isPlainObject(value.params))
  );
}

export function isResponse(value: unknown): boolean {
  return (
    isPlainObject(value) &&
    value.jsonrpc === '2.0' &&
    isId(value.id) &&
    !('method' in value) &&
    (isPlainObject(value.result) || isPlainObject(value.error))
  );
}

/** The id of a body to echo in an error, when it has a usable one. */
export function idOf(body: unknown): RequestId | null {
  return isPlainObject(body) && isId(body.id) ? body.id : null;
}

export function errorMessage(
  id: RequestId | null,
  code: number,
  message: string,
  data?: unknown,
): JsonObject {
  return { jsonrpc: '2.0', id, error: { code, message, ...(data !== undefined && { data }) } };
}

/** The `_meta` of a message's params, when it is an object. */
export function metaOf(params: unknown): JsonObject | undefined {
  const meta = isPlainObject(params) ? params._meta : undefined;

  return isPlainObject(meta) ? meta : undefined;
}
