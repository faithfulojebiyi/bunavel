import type { AuthInfo } from './auth-info.interface';

/**
 * Verifies the bearer tokens of MCP requests, as an OAuth resource server does.
 *
 * Return the token's AuthInfo to accept it (`expiresAt` and `resource` are required, and
 * `resource` must name `auth.resource`). Return null, or throw an error whose `status` is 401 (an
 * UnauthorizedException, bunavel/auth's JwtError), to refuse it: the client gets 401, "Invalid token" (the error's message is logged, not sent) and a
 * `WWW-Authenticate` challenge. Anything else thrown (the identity provider is down) is a 500.
 *
 *   class Verifier implements McpTokenVerifier {
 *     private readonly verifier = jwtTokenVerifier(inject(JwtService), {
 *       issuer: 'https://auth.example.com',
 *       audience: 'https://api.example.com/mcp',
 *     });
 *     verifyAccessToken(token: string) {
 *       return this.verifier.verifyAccessToken(token);
 *     }
 *   }
 */
export interface McpTokenVerifier {
  verifyAccessToken(
    token: string,
  ): AuthInfo | null | undefined | Promise<AuthInfo | null | undefined>;
}
