const isBlank = (c: string | undefined) => c === ' ' || c === '\t';

/** Strips spaces and tabs from both ends, in one linear pass (a regex is quadratic here). */
export function trimBlank(value: string | null): string | undefined {
  if (value === null) return undefined;

  let start = 0;
  let end = value.length;

  while (start < end && isBlank(value[start])) start++;

  while (end > start && isBlank(value[end - 1])) end--;

  return value.slice(start, end);
}
