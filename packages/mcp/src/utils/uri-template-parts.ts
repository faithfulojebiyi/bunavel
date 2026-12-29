import type { Part } from './uri-template-parse';

/** What a part starts with in a URI: a literal, or an expression's `.`, `/` or `#`. */
export function leadOf(part: Part): string {
  if (typeof part === 'string') return part;

  return part.operator === '.' || part.operator === '/' || part.operator === '#'
    ? part.operator
    : '';
}

/** How often `follow` occurs in the parts after the one following part `i`. */
export function laterCount(parts: readonly Part[], i: number, follow: string | undefined): number {
  if (!follow) return 0;

  let count = 0;

  for (let k = i + 2; k < parts.length; k++) {
    const part = parts[k]!;
    const text = typeof part === 'string' ? part : leadOf(part);

    for (let at = text.indexOf(follow); at !== -1; at = text.indexOf(follow, at + follow.length))
      count++;
  }

  return count;
}
