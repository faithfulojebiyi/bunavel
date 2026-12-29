import type { Class } from '@bunavel/core';
import type { McpTokenVerifier } from './mcp-token-verifier.interface';

/**
 * The HTTP endpoint as an OAuth 2.1 resource server: every request carries a bearer token
 * from one of `authorizationServers`, issued for `resource`. The protected resource metadata
 * (RFC 9728) is served at `/.well-known/oauth-protected-resource` and its path-aware form.
 */
export interface McpAuthOptions {
  /**
   * Verifies the tokens: a class or an instance. A class is built at boot, in the module that
   * imports McpModule (else the app's root), so it can `inject()` that module's providers.
   * See jwtTokenVerifier() for JWT access tokens.
   */
  verifier: McpTokenVerifier | Class<McpTokenVerifier>;
  /**
   * The canonical URL of this MCP server, e.g. `https://api.example.com/mcp`: the OAuth
   * `resource` parameter clients send, and the audience tokens must be issued for.
   */
  resource: string;
  /** Issuer URLs of the authorization servers whose tokens are accepted. */
  authorizationServers: string[];
  /** Scopes advertised in the metadata for clients to request. */
  scopesSupported?: string[];
  /** Scopes every request's token must carry; others get 403 `insufficient_scope`. */
  requiredScopes?: string[];
  /** `resource_name` in the metadata. */
  resourceName?: string;
  /** `resource_documentation` in the metadata: a URL. */
  resourceDocumentation?: string;
}
