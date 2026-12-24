/** A response body as read: parsed when it is JSON, else the text; undefined when empty. */
export function parseBody(text: string, contentType: string | null): unknown {
  if (text === '') return undefined;

  if ((contentType ?? '').includes('json'))
    try {
      return JSON.parse(text) as unknown;
    } catch {
      // Not JSON after all, or cut at the size limit: keep the text.
    }

  return text;
}
