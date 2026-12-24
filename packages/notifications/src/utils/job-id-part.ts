/**
 * One part of a queued job's id, encoded so parts joined with `-` can't run together: `-` and
 * every other character but letters, digits and `_.!~*'()` become `%XX`. BullMQ refuses `:` in
 * ids, and none is left.
 */
export function jobIdPart(part: string): string {
  // toWellFormed(): encodeURIComponent throws on a lone surrogate.
  return encodeURIComponent(part.toWellFormed()).replaceAll('-', '%2D');
}
