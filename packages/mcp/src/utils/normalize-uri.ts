/**
 * A URI in one canonical spelling: as `new URL()` writes it (lowercased scheme and host...),
 * with percent-encoded unreserved characters decoded (`%74` is `t`) and other escapes in
 * upper case (RFC 3986 §6.2.2). Two spellings of one resource meet at one key, so
 * `notes://secre%74` can't slip past `notes://secret`. A URI that won't parse is kept as given.
 */
export function normalized(uri: string): string {
  if (!URL.canParse(uri)) return uri;

  return new URL(uri).href.replace(/%([0-9a-f]{2})/gi, (escape, hex: string) => {
    const char = String.fromCharCode(Number.parseInt(hex, 16));

    return /[A-Za-z0-9\-._~]/.test(char) ? char : escape.toUpperCase();
  });
}

/**
 * A URI with every escape decoded, reserved ones included: the form a template variable sees.
 * Two URIs a template can't tell apart (`a/b` and `a%2Fb`) share it.
 */
export function decodedKey(uri: string): string {
  const canonical = normalized(uri);

  try {
    return decodeURIComponent(canonical);
  } catch {
    return canonical;
  }
}
