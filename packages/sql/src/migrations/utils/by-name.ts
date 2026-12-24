/**
 * Sort order for names and paths: by UTF-16 code unit, the same on every machine and locale
 * (so `20260101-a` runs before `20260102-a` everywhere).
 */
export function byName(a: string, b: string): number {
  if (a < b) return -1;

  return a > b ? 1 : 0;
}
