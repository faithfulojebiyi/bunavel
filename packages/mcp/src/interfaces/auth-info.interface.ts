/** A verified access token: what a token verifier returns, and what MCP calls read. */
export interface AuthInfo {
  /** The raw bearer token. */
  token: string;
  /** The OAuth client the token was issued to. */
  clientId: string;
  /** The scopes the token grants. */
  scopes: string[];
  /** When the token expires, in seconds since the epoch. Required: a token without it is refused. */
  expiresAt: number;
  /**
   * The audience the token was issued for (RFC 8707): one of them must name `auth.resource`, or
   * the token is refused.
   */
  resource: string | URL | Array<string | URL>;
  /** Claims or introspection data worth keeping: the subject, a tenant, ... */
  extra?: Record<string, unknown>;
}
