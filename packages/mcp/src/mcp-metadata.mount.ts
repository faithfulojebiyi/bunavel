import { inject } from '@bunavel/core';
import { Mount, type Mountable } from '@bunavel/http';
import { McpAuthGate } from './auth/mcp-auth-gate';

const ROOT = '/.well-known/oauth-protected-resource';

/**
 * Serves the protected resource metadata (RFC 9728) with the `auth` option: at the
 * well-known path suffixed with the resource's path (`/.well-known/oauth-protected-resource/mcp`),
 * which challenges name, and at the bare well-known path for clients that try it first.
 */
@Mount()
export class McpMetadataMount implements Mountable {
  private readonly gate = inject(McpAuthGate);
  readonly observe = true;

  get path(): string | null {
    return this.gate.enabled ? ROOT : null;
  }

  fetch(req: Request): Response {
    const { pathname } = new URL(req.url);
    const path = pathname.replace(/\/$/, '');

    if (path !== ROOT && path !== this.gate.metadataPath)
      return new Response('Not Found', { status: 404 });

    if (req.method === 'OPTIONS')
      return new Response(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, OPTIONS',
          'Access-Control-Allow-Headers':
            req.headers.get('access-control-request-headers') ??
            'MCP-Protocol-Version, Authorization',
          'Access-Control-Max-Age': '86400',
          Vary: 'Access-Control-Request-Headers',
        },
      });

    if (req.method !== 'GET' && req.method !== 'HEAD')
      return new Response('Method Not Allowed', {
        status: 405,
        headers: { Allow: 'GET, HEAD, OPTIONS' },
      });

    // Browser-based clients fetch it cross-origin.
    return Response.json(this.gate.metadata(), {
      headers: { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=3600' },
    });
  }
}
