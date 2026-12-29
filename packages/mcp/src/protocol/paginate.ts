import { ErrorCode } from './error-codes';
import { McpError } from './mcp-error';

/**
 * One page of a list: opaque cursors are base64url offsets (a missing or null cursor is the first
 * page). Without a page size, everything.
 */
export function paginate<T>(
  items: readonly T[],
  cursor: unknown,
  pageSize: number | undefined,
): { page: readonly T[]; nextCursor?: string } {
  let start = 0;

  if (cursor !== undefined && cursor !== null) {
    const text =
      typeof cursor === 'string' ? Buffer.from(cursor, 'base64url').toString('utf8') : '';
    const offset = /^\d+$/.test(text) ? Number(text) : Number.NaN;

    if (
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      offset > items.length ||
      pageSize === undefined
    )
      throw new McpError(ErrorCode.InvalidParams, 'Invalid cursor');

    start = offset;
  }

  if (pageSize === undefined) return { page: items };

  const end = start + pageSize;

  return end < items.length
    ? { page: items.slice(start, end), nextCursor: Buffer.from(String(end)).toString('base64url') }
    : { page: items.slice(start) };
}
