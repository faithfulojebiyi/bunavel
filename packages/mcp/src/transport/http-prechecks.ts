import type { McpHttpOptions } from '../interfaces/mcp-module-options.interface';
import { ErrorCode } from '../protocol/error-codes';
import { jsonError } from './json-error';
import { checkOrigin } from './origin-check';
import { isJsonContentType } from './read-body';

/**
 * What the endpoint refuses before reading anything: a disallowed Origin or Host (403), a
 * method other than POST (405), a body that isn't JSON (415). Undefined when the request passes.
 */
export function precheck(req: Request, options: McpHttpOptions | undefined): Response | undefined {
  const forbidden = checkOrigin(req, options);

  if (forbidden) return jsonError(403, ErrorCode.ConnectionClosed, forbidden);

  if (req.method !== 'POST') {
    const res = jsonError(405, ErrorCode.ConnectionClosed, 'Method not allowed.');

    res.headers.set('Allow', 'POST');

    return res;
  }

  if (!isJsonContentType(req.headers.get('content-type')))
    return jsonError(
      415,
      ErrorCode.ConnectionClosed,
      'Unsupported Media Type: Content-Type must be application/json',
    );

  return undefined;
}
