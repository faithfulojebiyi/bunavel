import { HttpException, ValidationException } from '@bunavel/http';
import { INTERNAL_ERROR_MESSAGE } from '../mcp.constants';
import { ErrorCode } from './error-codes';
import { McpError, resourceNotFound } from './mcp-error';

/** Turns an error into an HttpException, as the app's error mappers do (`app.mapError()`). */
export type HttpMapper = (error: unknown) => HttpException | undefined;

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
    if (known.status >= 500) report(error);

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

  report(error);

  return new McpError(ErrorCode.InternalError, INTERNAL_ERROR_MESSAGE);
}
