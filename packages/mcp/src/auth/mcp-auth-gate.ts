import { type Class, inject, ModuleRef } from '@bunavel/core';
import { appLogger } from '@bunavel/core/internal';
import type { AuthInfo } from '../interfaces/auth-info.interface';
import type { McpAuthOptions } from '../interfaces/mcp-auth-options.interface';
import type { McpTokenVerifier } from '../interfaces/mcp-token-verifier.interface';
import { MCP_OPTIONS, STDERR_LOGGER } from '../mcp.constants';
import { inAppModule } from '../utils/app-module';
import { bearerChallenge, oauthError } from './www-authenticate';

const WELL_KNOWN = '/.well-known/oauth-protected-resource';

/** Resource URLs compare without a fragment or a trailing slash. */
const comparable = (url: unknown) => String(url).replace(/#.*$/, '').replace(/\/$/, '');

/**
 * The HTTP endpoint as an OAuth 2.1 resource server: verifies bearer tokens, answers 401 with
 * a challenge naming the protected resource metadata, and 403 `insufficient_scope` for a
 * primitive whose scopes the token lacks (step-up authorization).
 * @internal
 */
export class McpAuthGate {
  private readonly auth: McpAuthOptions | undefined = inject(MCP_OPTIONS).auth;
  private readonly moduleRef = inject(ModuleRef);
  private _verifier: McpTokenVerifier | undefined;
  private readonly logger = appLogger('McpModule', STDERR_LOGGER);

  /** A verifier class is built at boot, so one it can't be built fails the boot, not a request. */
  onModuleInit(): void {
    if (this.auth) void this.verifier;
  }

  get enabled(): boolean {
    return this.auth !== undefined;
  }

  /** Where the metadata is served: the well-known path, suffixed with the resource's path. */
  get metadataPath(): string {
    const path = new URL(this.options.resource).pathname.replace(/\/$/, '');

    return `${WELL_KNOWN}${path}`;
  }

  /** The metadata's URL, as challenges name it. */
  get metadataUrl(): string {
    return new URL(this.metadataPath, this.options.resource).href;
  }

  /** `auth.verifier`: a class is built once, where it sees the app's providers (inAppModule). */
  private get verifier(): McpTokenVerifier {
    const v = this.options.verifier;

    return (this._verifier ??=
      typeof v === 'function'
        ? inAppModule(this.moduleRef, (m) => m.instantiate(v as Class<McpTokenVerifier>))
        : v);
  }

  private get options(): McpAuthOptions {
    if (!this.auth) throw new Error('McpModule: no auth option');

    return this.auth;
  }

  /** The protected resource metadata (RFC 9728). */
  metadata(): Record<string, unknown> {
    const { resource, authorizationServers, scopesSupported, resourceName, resourceDocumentation } =
      this.options;

    return {
      resource,
      authorization_servers: authorizationServers,
      ...(scopesSupported !== undefined && { scopes_supported: scopesSupported }),
      bearer_methods_supported: ['header'],
      ...(resourceName !== undefined && { resource_name: resourceName }),
      ...(resourceDocumentation !== undefined && { resource_documentation: resourceDocumentation }),
    };
  }

  /** The request's verified token, or the response refusing it. */
  async authenticate(req: Request): Promise<{ authInfo: AuthInfo } | { response: Response }> {
    const options = this.options;
    const required = options.requiredScopes ?? [];
    const refuse = (description: string) => ({
      response: oauthError(
        401,
        'invalid_token',
        description,
        bearerChallenge('invalid_token', description, required, this.metadataUrl),
      ),
    });
    const header = req.headers.get('authorization');

    if (!header) {
      // No credentials: a bare challenge (RFC 6750 section 3.1), with no error code.
      const challenge = bearerChallenge(undefined, undefined, required, this.metadataUrl);

      return {
        response: oauthError(401, 'invalid_token', 'Missing Authorization header', challenge),
      };
    }

    const [type, token, extra] = header.trim().split(/\s+/);

    if (type?.toLowerCase() !== 'bearer' || !token || extra !== undefined)
      return refuse("Invalid Authorization header format, expected 'Bearer TOKEN'");

    let info: AuthInfo | null | undefined;

    try {
      info = await this.verifier.verifyAccessToken(token);
    } catch (error) {
      // A verifier refusing the token itself: a plain 401, its message kept out of the answer.
      if ((error as { status?: unknown } | null)?.status === 401) {
        this.logger.debug('MCP token verifier refused a token', error);

        return refuse('Invalid token');
      }

      this.logger.error('MCP token verifier failed', error);

      return { response: oauthError(500, 'server_error', 'Internal Server Error') };
    }

    if (!info) return refuse('Invalid token');

    if (typeof info.expiresAt !== 'number' || Number.isNaN(info.expiresAt))
      return refuse('Token has no expiration time');

    if (info.expiresAt < Date.now() / 1000) return refuse('Token has expired');

    // As the reference SDK has it: a token must name this server as its audience (a URL object
    // compares as its text); one naming none could be for any server.
    const audiences = [info.resource ?? []].flat();

    if (!audiences.some((aud) => comparable(aud) === comparable(options.resource)))
      return refuse('Token was not issued for this resource');

    // A verifier may leave `scopes` out (RFC 7662 makes `scope` optional): it grants none.
    const scopes = Array.isArray(info.scopes) ? info.scopes : [];

    if (!required.every((scope) => scopes.includes(scope)))
      return { response: this.insufficient(required) };

    return { authInfo: { ...info, scopes, token } };
  }

  /** The 403 asking for `scopes` (and the module's required ones) when the token lacks some. */
  scopeChallenge(
    authInfo: AuthInfo | undefined,
    scopes: readonly string[] | undefined,
  ): Response | undefined {
    if (!this.auth || !authInfo || !scopes || scopes.every((s) => authInfo.scopes.includes(s)))
      return undefined;

    return this.insufficient([...new Set([...(this.auth.requiredScopes ?? []), ...scopes])]);
  }

  private insufficient(scopes: readonly string[]): Response {
    return oauthError(
      403,
      'insufficient_scope',
      'Insufficient scope',
      bearerChallenge('insufficient_scope', 'Insufficient scope', scopes, this.metadataUrl),
    );
  }
}
