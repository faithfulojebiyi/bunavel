const quoted = (value: string) => value.replace(/[\\"]/g, '\\$&').replace(/[^\x20-\x7e]/g, ' ');

/** An RFC 6750 bearer challenge, pointing at the RFC 9728 metadata. */
export function bearerChallenge(
  error: 'invalid_token' | 'insufficient_scope' | undefined,
  description: string | undefined,
  scopes: readonly string[],
  resourceMetadata: string,
): string {
  const parts: string[] = [];

  if (error) parts.push(`error="${error}"`);

  if (description) parts.push(`error_description="${quoted(description)}"`);

  if (scopes.length > 0) parts.push(`scope="${quoted(scopes.join(' '))}"`);

  parts.push(`resource_metadata="${quoted(resourceMetadata)}"`);

  return `Bearer ${parts.join(', ')}`;
}

/** An OAuth error response (RFC 6750 section 3). */
export function oauthError(
  status: number,
  error: string,
  description: string,
  challenge?: string,
): Response {
  const headers: Record<string, string> = { 'Cache-Control': 'no-store' };

  if (challenge) headers['WWW-Authenticate'] = challenge;

  return Response.json({ error, error_description: description }, { status, headers });
}
