// Step-up before header checks, a null cursor, and every boot registration's error.
import { expect, spyOn, test } from 'bun:test';
import { Bunavel, Injectable, Module } from 'bunavel';
import { McpModule, McpRegistry, Tool } from 'bunavel/mcp';
import { McpTestClient } from 'bunavel/mcp/testing';
import { z } from 'zod';
import { paginate } from '../packages/mcp/src/protocol/paginate';

const RESOURCE = 'https://api.example.com/mcp';

@Injectable()
class Regional {
  @Tool({
    scopes: ['notes:write'],
    inputSchema: z.object({ region: z.string().meta({ 'x-mcp-header': 'Region' }) }),
  })
  regional({ region }: { region: string }) {
    return region;
  }

  @Tool()
  taken() {
    return 'decorated';
  }
}

test('a token lacking the scope gets the step-up 403, even with headers that disagree', async () => {
  @Module({
    imports: [
      McpModule.forRoot({
        name: 'x',
        version: '1',
        auth: {
          verifier: {
            verifyAccessToken: (token: string) => ({
              token,
              clientId: 'c',
              scopes: [],
              expiresAt: 4_102_444_800,
              resource: RESOURCE,
            }),
          },
          resource: RESOURCE,
          authorizationServers: ['https://auth.example.com'],
        },
      }),
    ],
    providers: [Regional],
  })
  class Gated {}

  const app = await Bunavel.create(Gated);

  await app.init();

  const mcp = await McpTestClient.create(app, { headers: { authorization: 'Bearer t' } });
  const res = await mcp.post(
    {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'regional',
        arguments: { region: 'eu' },
        _meta: {
          'io.modelcontextprotocol/protocolVersion': '2026-07-28',
          'io.modelcontextprotocol/clientCapabilities': {},
        },
      },
    },
    {
      'mcp-protocol-version': '2026-07-28',
      'mcp-method': 'tools/call',
      'mcp-name': 'regional',
      'mcp-param-region': 'us',
    },
  );

  expect(res.status).toBe(403);
  expect(res.headers.get('www-authenticate')).toContain('error="insufficient_scope"');
  await app.close();
});

test('a null cursor is the first page', () => {
  expect(paginate([1, 2, 3], null, 2)).toEqual({ page: [1, 2], nextCursor: expect.any(String) });
  expect(paginate([1, 2, 3], null, undefined)).toEqual({ page: [1, 2, 3] });
});

test("one bad boot registration doesn't hide the next one's error", async () => {
  @Module({ imports: [McpModule.forRoot({ name: 'x', version: '1' })], providers: [Regional] })
  class Clashing {}

  const app = await Bunavel.create(Clashing);
  const logged = spyOn(console, 'error').mockImplementation(() => {});
  const registry = app.get(McpRegistry);

  registry.registerTool({ name: 'regional' }, () => 'first');
  registry.registerTool({ name: 'taken' }, () => 'second');

  try {
    await expect(app.init()).rejects.toThrow('MCP tool "regional" is declared twice');
    expect(JSON.stringify(logged.mock.calls.map((c) => String(c[1] ?? c[0])))).toContain(
      'MCP tool \\"taken\\" is declared twice',
    );
  } finally {
    logged.mockRestore();
    await app.close().catch(() => {});
  }
});

test("a decorated duplicate doesn't hide a runtime registration's error", async () => {
  @Injectable()
  class Again {
    @Tool()
    taken() {
      return 'again';
    }
  }

  @Module({
    imports: [McpModule.forRoot({ name: 'x', version: '1' })],
    providers: [Regional, Again],
  })
  class Twice {}

  const app = await Bunavel.create(Twice);
  const logged = spyOn(console, 'error').mockImplementation(() => {});

  app.get(McpRegistry).registerTool({ name: 'regional' }, () => 'clash');

  try {
    await expect(app.init()).rejects.toThrow('MCP tool "taken" is declared twice');
    expect(JSON.stringify(logged.mock.calls.map((c) => String(c[1] ?? c[0])))).toContain(
      'MCP tool \\"regional\\" is declared twice',
    );
  } finally {
    logged.mockRestore();
    await app.close().catch(() => {});
  }
});
