// The MCP endpoint as an OAuth resource server: challenges, metadata (RFC 9728), scopes.
import { afterAll, beforeAll, expect, spyOn, test } from 'bun:test';
import { Bunavel, Injectable, Module, type Application } from 'bunavel';
import {
  type AuthInfo,
  type McpExecutionContext,
  McpModule,
  type McpTokenVerifier,
  Tool,
} from 'bunavel/mcp';
import { McpTestClient, type McpTestError } from 'bunavel/mcp/testing';

const RESOURCE = 'https://api.example.com/mcp';
const METADATA = 'https://api.example.com/.well-known/oauth-protected-resource/mcp';
const future = () => Math.floor(Date.now() / 1000) + 600;

class Verifier implements McpTokenVerifier {
  verifyAccessToken(token: string): AuthInfo | null {
    if (token === 'down') throw new Error('idp down');

    const tokens: Record<string, AuthInfo> = {
      reader: {
        token,
        clientId: 'app',
        scopes: ['notes:read'],
        expiresAt: future(),
        resource: RESOURCE,
      },
      writer: {
        token,
        clientId: 'app',
        scopes: ['notes:read', 'notes:write'],
        expiresAt: future(),
        resource: RESOURCE,
      },
      expired: { token, clientId: 'app', scopes: ['notes:read'], expiresAt: 1, resource: RESOURCE },
      elsewhere: {
        token,
        clientId: 'app',
        scopes: ['notes:read'],
        expiresAt: future(),
        resource: 'https://other.example.com/mcp',
      },
    };

    return tokens[token] ?? null;
  }
}

@Injectable()
class Notes {
  @Tool()
  read(_: unknown, ctx: McpExecutionContext) {
    return ctx.authInfo?.scopes.join(' ') ?? 'anonymous';
  }

  @Tool({ scopes: ['notes:write'] })
  write() {
    return 'written';
  }
}

@Module({
  imports: [
    McpModule.forRoot({
      name: 'notes',
      version: '1.0.0',
      auth: {
        verifier: Verifier,
        resource: RESOURCE,
        authorizationServers: ['https://auth.example.com'],
        scopesSupported: ['notes:read', 'notes:write'],
        requiredScopes: ['notes:read'],
      },
    }),
  ],
  providers: [Notes],
})
class AppModule {}

let app: Application;

beforeAll(async () => {
  app = await Bunavel.create(AppModule);
  await app.init();
});
afterAll(() => app.close());

const as = (token: string) =>
  McpTestClient.create(app, { headers: { authorization: `Bearer ${token}` } });

test('the protected resource metadata', async () => {
  for (const path of [
    '/.well-known/oauth-protected-resource/mcp',
    '/.well-known/oauth-protected-resource',
  ]) {
    const res = await app.handle(path);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      resource: RESOURCE,
      authorization_servers: ['https://auth.example.com'],
      scopes_supported: ['notes:read', 'notes:write'],
      bearer_methods_supported: ['header'],
    });
  }
});

test('no token: 401 with a challenge naming the metadata', async () => {
  const res = await (
    await McpTestClient.create(app)
  ).post({ jsonrpc: '2.0', id: 1, method: 'ping' });

  expect(res.status).toBe(401);
  expect(res.headers.get('www-authenticate')).toBe(
    `Bearer scope="notes:read", resource_metadata="${METADATA}"`,
  );
});

test('bad tokens: 401 invalid_token; a failing verifier: 500', async () => {
  for (const [token, reason] of [
    ['nope', 'Invalid token'],
    ['expired', 'Token has expired'],
    ['elsewhere', 'Token was not issued for this resource'],
  ]) {
    const res = await (await as(token!)).post({ jsonrpc: '2.0', id: 1, method: 'ping' });

    expect(res.status).toBe(401);
    expect(res.headers.get('www-authenticate')).toContain(
      `error="invalid_token", error_description="${reason}"`,
    );
  }

  const quiet = spyOn(console, 'error').mockImplementation(() => {});

  expect((await (await as('down')).post({ jsonrpc: '2.0', id: 1, method: 'ping' })).status).toBe(
    500,
  );
  quiet.mockRestore();
});

test("authInfo reaches calls; a primitive's scopes step up with 403", async () => {
  const reader = await as('reader');

  expect((await reader.callTool('read')).content).toEqual([{ type: 'text', text: 'notes:read' }]);

  const denied = await reader.post(
    {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'write',
        arguments: {},
        _meta: {
          'io.modelcontextprotocol/protocolVersion': '2026-07-28',
          'io.modelcontextprotocol/clientCapabilities': {},
        },
      },
    },
    { 'mcp-protocol-version': '2026-07-28', 'mcp-method': 'tools/call', 'mcp-name': 'write' },
  );

  expect(denied.status).toBe(403);
  expect(denied.headers.get('www-authenticate')).toContain('error="insufficient_scope"');
  expect(denied.headers.get('www-authenticate')).toContain('scope="notes:read notes:write"');
  expect((await (await as('writer')).callTool('write')).content).toEqual([
    { type: 'text', text: 'written' },
  ]);
  expect(await reader.callTool('nope').catch((e: McpTestError) => e.code)).toBe(-32602);
});

test('jwtTokenVerifier: a refused token is 401, a key set that is down is a server error', async () => {
  const { jwtTokenVerifier } = await import('bunavel/mcp');
  const { JwtError, JwksError } = await import('bunavel/auth');
  const verifier = (error: Error) =>
    jwtTokenVerifier(
      { verify: () => Promise.reject(error) },
      { issuer: 'https://auth.example.com', audience: RESOURCE },
    );

  const refusal = (error: Error) =>
    Promise.resolve()
      .then(() => verifier(error).verifyAccessToken('t'))
      .catch((e: unknown) => e);

  expect(await refusal(new JwtError('expired', 'Token has expired'))).toMatchObject({
    status: 401,
  });

  const outage = new JwksError('fetch failed');

  expect(await refusal(outage)).toBe(outage);
});

test('a verifier result as the reference SDK reads it: URL audience, no scopes, no audience', async () => {
  const status = async (info: Record<string, unknown>) => {
    @Module({
      imports: [
        McpModule.forRoot({
          name: 'x',
          version: '1',
          auth: {
            verifier: {
              verifyAccessToken: (token: string) =>
                ({ token, clientId: 'c', expiresAt: 4_102_444_800, ...info }) as never,
            },
            resource: RESOURCE,
            authorizationServers: ['https://auth.example.com'],
            requiredScopes: ['notes:read'],
          },
        }),
      ],
    })
    class Gate {}

    const gated = await Bunavel.create(Gate);

    await gated.init();

    const mcp = await McpTestClient.create(gated, { headers: { authorization: 'Bearer t' } });
    const res = await mcp.post({ jsonrpc: '2.0', id: 1, method: 'ping' });

    await gated.close();

    return res.status;
  };

  expect(await status({ resource: new URL(RESOURCE), scopes: ['notes:read'] })).toBe(200);
  // No scopes: grants none (403 asking for them), not a crash.
  expect(await status({ resource: RESOURCE })).toBe(403);
  // Naming no audience: could be for any server.
  expect(await status({ scopes: ['notes:read'] })).toBe(401);
});

test("a verifier's own 401 is a plain invalid_token: its message (even a non-string) isn't sent", async () => {
  const status = async (thrown: unknown) => {
    @Module({
      imports: [
        McpModule.forRoot({
          name: 'x',
          version: '1',
          auth: {
            verifier: {
              verifyAccessToken: () => {
                throw thrown;
              },
            },
            resource: RESOURCE,
            authorizationServers: ['https://auth.example.com'],
          },
        }),
      ],
    })
    class Gate {}

    const gated = await Bunavel.create(Gate);

    await gated.init();

    const mcp = await McpTestClient.create(gated, { headers: { authorization: 'Bearer t' } });
    const res = await mcp.post({ jsonrpc: '2.0', id: 1, method: 'ping' });

    await gated.close();

    return {
      status: res.status,
      challenge: res.headers.get('www-authenticate'),
      body: await res.text(),
    };
  };

  for (const thrown of [
    Object.assign(new Error('user 42 is banned by rule db://internal/7'), { status: 401 }),
    { status: 401, message: { detail: 'object' } },
  ]) {
    const res = await status(thrown);

    expect(res.status).toBe(401);
    expect(res.challenge).toContain('error="invalid_token", error_description="Invalid token"');
    expect(res.body).not.toContain('internal');
    expect(res.body).not.toContain('detail');
  }
});
