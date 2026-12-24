/**
 * Whether a seeder's `name` is the one `wanted`: exactly, or without its leading number and
 * separator (`roles` is `01-roles` and `20261224120000_roles`).
 */
export function seederMatches(name: string, wanted: string): boolean {
  return name === wanted || name.replace(/^\d+[-_.]/, '') === wanted;
}
