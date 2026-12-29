import type { AuthInfo } from '../interfaces/auth-info.interface';
import type { McpTokenVerifier } from '../interfaces/mcp-token-verifier.interface';

/** What jwtTokenVerifier() needs of a JWT service: bunavel/auth's JwtService fits. */
export interface JwtVerifying {
  verify(
    token: string,
    options?: { issuer?: string | readonly string[]; audience?: string | readonly string[] },
  ): Promise<unknown> | unknown;
}

export interface JwtTokenVerifierOptions {
  /** The authorization servers' issuer URLs (the `iss` claim). */
  issuer: string | readonly string[];
  /** The MCP server's resource URL: the `aud` claim tokens must carry. */
  audience: string;
}

const scopesOf = (claims: Record<string, unknown>): string[] => {
  const raw = claims.scope ?? claims.scp;

  if (typeof raw === 'string') return raw.split(' ').filter(Boolean);

  return Array.isArray(raw) ? raw.filter((s): s is string => typeof s === 'string') : [];
};

/**
 * A token verifier for JWT access tokens (RFC 9068): verifies the signature, issuer,
 * audience and expiry with `jwt` (bunavel/auth's JwtService, configured with the
 * authorization server's keys), and reads `client_id` (or `azp`), `scope` (or `scp`) and
 * `sub`. A token the service refuses is a 401.
 *
 *   auth: { verifier: jwtTokenVerifier(jwt, { issuer: 'https://auth.example.com', audience: resource }), ... }
 */
export function jwtTokenVerifier(
  jwt: JwtVerifying,
  options: JwtTokenVerifierOptions,
): McpTokenVerifier {
  return {
    async verifyAccessToken(token: string): Promise<AuthInfo> {
      let claims: Record<string, unknown>;

      try {
        claims = (await jwt.verify(token, {
          issuer: options.issuer,
          audience: options.audience,
        })) as Record<string, unknown>;
      } catch (error) {
        // Only the token's own faults refuse it (401). Anything else, such as a JWKS endpoint
        // that is down, is the server's: rethrown, so the client keeps its token (500).
        if ((error as { status?: unknown } | null)?.status !== 401) throw error;

        throw Object.assign(
          new Error((error as Error).message || 'Invalid token', { cause: error }),
          { status: 401 },
        );
      }

      const clientId = claims.client_id ?? claims.azp ?? claims.sub;

      return {
        token,
        clientId: typeof clientId === 'string' ? clientId : '',
        scopes: scopesOf(claims),
        expiresAt: typeof claims.exp === 'number' ? claims.exp : Number.NaN,
        resource: options.audience,
        extra: claims,
      };
    },
  };
}
