import { HttpException, ServiceUnavailableException, ValidationException } from '@bunavel/http';
import { INTERNAL_ERROR_MESSAGE } from '../mcp.constants';
import { ErrorCode } from './error-codes';
import { McpError, resourceNotFound } from './mcp-error';

/** Turns an error into an HttpException, as the app's error mappers do (`app.mapError()`). */
export type HttpMapper = (error: unknown) => HttpException | undefined;

/** The 503s an interceptor's own aborted `next({ signal })` became: expected, never reported. */
const attemptAborts = new WeakSet<HttpException>();

/** The 503 answering an interceptor's aborted attempt (its deadline), as routes answer it. */
export function attemptAborted(cause: unknown): HttpException {
  const error = new ServiceUnavailableException('The operation was aborted', { cause });

  attemptAborts.add(error);

  return error;
}

const expected = (error: unknown) => error instanceof HttpException && attemptAborts.has(error);

/** What to say about an error to the client: its own message, or none (an unexpected one). */
function exposable(error: unknown, map: HttpMapper): McpError | HttpException | undefined {
  if (error instanceof McpError || error instanceof HttpException) return error;

  return map(error);
}

function httpText(error: HttpException): string {
  if (error instanceof ValidationException)
    return `Invalid arguments: ${error.issues.map((i) => (i.path ? `${i.path}: ${i.message}` : i.message)).join('; ')}`;

  return error.message;
}

/**
 * A tool's failure as the text of its `isError` result. An McpError's or HttpException's
 * message is the model's to read; any other error is logged by `report` and answered as
 * `Internal server error`, so internals don't leak to the client.
 */
export function toolErrorText(
  error: unknown,
  map: HttpMapper,
  report: (error: unknown) => void,
): string {
  const known = exposable(error, map);

  if (known instanceof McpError) return known.message;

  if (known instanceof HttpException) {
    if (known.status >= 500 && !expected(known)) report(error);

    return known.status >= 500 && known.status !== 503 ? INTERNAL_ERROR_MESSAGE : httpText(known);
  }

  report(error);

  return INTERNAL_ERROR_MESSAGE;
}

/**
 * A resource's or prompt's failure as the JSON-RPC error that answers it: an McpError as is;
 * an HttpException 404 as resource-not-found (resources) or invalid params; 400 and 422 as
 * invalid params; other 4xx as invalid request; anything else as an internal error, logged.
 */
export function toMcpError(
  error: unknown,
  map: HttpMapper,
  report: (error: unknown) => void,
  resourceUri?: string,
): McpError {
  const known = exposable(error, map);

  if (known instanceof McpError) return known;

  if (known instanceof HttpException) {
    if (known.status === 404 && resourceUri !== undefined) return resourceNotFound(resourceUri);

    if (known.status === 404 || known.status === 400 || known.status === 422)
      return new McpError(ErrorCode.InvalidParams, httpText(known));

    if (known.status < 500) return new McpError(ErrorCode.InvalidRequest, httpText(known));
  }

  // An interceptor's deadline: expected, so not reported, and said as routes say it.
  if (expected(known))
    return new McpError(ErrorCode.InternalError, httpText(known as HttpException));

  report(error);

  return new McpError(ErrorCode.InternalError, INTERNAL_ERROR_MESSAGE);
}
