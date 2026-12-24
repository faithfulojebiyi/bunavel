/** `object[key]` when it is a non-empty string (or a number, as a string), else undefined. */
export function stringProperty(object: object, key: string): string | undefined {
  const value = (object as Record<string, unknown>)[key];

  if (typeof value === 'number' && Number.isFinite(value)) return String(value);

  return typeof value === 'string' && value !== '' ? value : undefined;
}
