/** A header value split into its type and parameters (RFC 2045, RFC 2183). */
export interface HeaderParams {
  /** The value before the first `;`, trimmed and lowercased (`'form-data'`, `'multipart/form-data'`). */
  type: string;
  /** Parameters by lowercased name; the first of a repeated name wins. */
  params: Map<string, string>;
}

const isSpace = (c: string | undefined) => c === ' ' || c === '\t';

/**
 * Splits `form-data; name="a"; filename="b.png"`. Values are tokens or quoted strings, where
 * a backslash escapes the next character; whitespace around `;` and `=` is allowed.
 */
export function parseHeaderParams(value: string): HeaderParams {
  const n = value.length;
  const semi = value.indexOf(';');
  const type = (semi === -1 ? value : value.slice(0, semi)).trim().toLowerCase();
  const params = new Map<string, string>();
  let i = semi === -1 ? n : semi + 1;

  while (i < n) {
    let end = i;

    while (end < n && value[end] !== '=' && value[end] !== ';') end++;

    const key = value.slice(i, end).trim().toLowerCase();

    if (end >= n || value[end] === ';') {
      // A parameter without a value: nothing to keep.
      i = end + 1;
      continue;
    }

    i = end + 1;

    while (isSpace(value[i])) i++;

    let param: string;

    if (value[i] === '"') {
      param = '';
      i++;

      while (i < n && value[i] !== '"') {
        if (value[i] === '\\' && i + 1 < n) i++;

        param += value[i++];
      }

      // Past the closing quote, then up to the next parameter.
      i++;

      while (i < n && value[i] !== ';') i++;
    } else {
      let stop = i;

      while (stop < n && value[stop] !== ';') stop++;

      param = value.slice(i, stop).trim();
      i = stop;
    }

    i++;

    if (key !== '' && !params.has(key)) params.set(key, param);
  }

  return { type, params };
}
