import { SERVER_CLOSING } from '../utils/settled-within';
import { ErrorCode } from './error-codes';

/**
 * A JSON-RPC error the client receives as it is: throw one from a resource or prompt to
 * choose the code, message and data (anything else they throw is mapped: an HttpException by
 * its status, other errors to an internal error). From a tool, its message becomes the text
 * of a result with `isError: true`, as every tool error does.
 *
 *   throw new McpError(ErrorCode.InvalidParams, 'Unknown region', { region });
 */
export class McpError extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly data?: unknown,
  ) {
    super(message);
    this.name = 'McpError';
  }

  toJSON(): { code: number; message: string; data?: unknown } {
    return {
      code: this.code,
      message: this.message,
      ...(this.data !== undefined && { data: this.data }),
    };
  }
}

/** The answer to a request the server's close cancelled before it ran (caused by the close). */
export function serverClosing(): McpError {
  const error = new McpError(ErrorCode.InternalError, 'Internal error: the server is closing');

  error.cause = SERVER_CLOSING;

  return error;
}

/** Whether `error` is serverClosing()'s: answered as a JSON-RPC error by every method. */
export function isServerClosing(error: unknown): boolean {
  return error instanceof McpError && error.cause === SERVER_CLOSING;
}

/** The spec's resource-not-found error: invalid params, with the URI as data. */
export function resourceNotFound(uri: string): McpError {
  return new McpError(ErrorCode.InvalidParams, `Resource not found: ${uri}`, { uri });
}

/**
 * A request needed a client capability the request did not declare (2026-07-28: HTTP 400).
 * `required` lists them as capability objects, e.g. `{ elicitation: { form: {} } }`.
 */
export function missingClientCapability(required: Record<string, unknown>): McpError {
  return new McpError(
    ErrorCode.MissingRequiredClientCapability,
    `Missing required client capability: ${Object.keys(required).join(', ')}`,
    { requiredCapabilities: required },
  );
}
