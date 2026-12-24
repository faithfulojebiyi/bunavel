/** `ids` as a list, checked: strings of 1 to 64 characters, as the id column holds. */
export function checkIds(ids: string | readonly string[]): string[] {
  const list = typeof ids === 'string' ? [ids] : [...ids];

  for (const id of list)
    if (typeof id !== 'string' || id === '' || id.length > 64)
      throw new TypeError(
        `notifications store: an id must be a string of 1 to 64 characters, got ${String(id)}`,
      );

  return list;
}
