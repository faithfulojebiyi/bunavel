// A fixed resource with a parameter tail is still that resource, subscriptions under another
// spelling are notified, Blob contents are sent as base64, and stdio shutdown waits for a call.
import { expect, test } from 'bun:test';
import { Bunavel, Injectable, Module } from 'bunavel';
import {
  type AuthInfo,
  McpModule,
  McpNotifier,
  McpStdio,
  type McpTokenVerifier,
  Resource,
  ResourceTemplate,
  Tool,
} from 'bunavel/mcp';
import { McpTestClient, type McpTestError } from 'bunavel/mcp/testing';

const RESOURCE = 'https://api.example.com/mcp';

class Verifier implements McpTokenVerifier {
  verifyAccessToken(token: string): AuthInfo {
    return {
      token,
      clientId: 'app',
      scopes: token === 'admin' ? ['config:admin'] : [],
      expiresAt: Math.floor(Date.now() / 1000) + 600,
      resource: RESOURCE,
    };
  }
}

@Injectable()
class Config {
  @Resource({ uri: 'config://app/settings', scopes: ['config:admin'] })
  settings() {
    return 'fixed:settings';
  }

  @Resource({ uri: 'cfg://app/hidden' })
  hidden() {
    return 'fixed:hidden';
  }

  @Resource({ uri: 'notes://secret' })
  secret() {
    return 'fixed:secret';
  }

  @Resource({ uri: 'bin://blob' })
  blob() {
    return { uri: 'bin://blob', blob: new Blob(['hi']) };
  }

  @ResourceTemplate({ uriTemplate: 'config://app/{name}{?format}' })
  config({ name }: { name: string }) {
    return `template:${name}`;
  }

  @ResourceTemplate({ uriTemplate: 'cfg://app/{name}{&r}' })
  amp({ name }: { name: string }) {
    return `amp:${name}`;
  }

  @ResourceTemplate({ uriTemplate: 'config://app/{name}{;v}' })
  semi({ name }: { name: string }) {
    return `semi:${name}`;
  }

  @ResourceTemplate({ uriTemplate: 'cfg://{+path}{?v}' })
  cfg({ path }: { path: string }) {
    return `template:${path}`;
  }
}

@Module({
  imports: [
    McpModule.forRoot({
      name: 'x',
      version: '1',
      auth: { verifier: Verifier, resource: RESOURCE, authorizationServers: ['https://a.example'] },
      filter: (all) => ({ resources: all.resources.filter((r) => r.uri !== 'cfg://app/hidden') }),
    }),
  ],
  providers: [Config],
})
class AppModule {}

const as = async (token: string) => {
  const app = await Bunavel.create(AppModule);

  await app.init();

  return {
    app,
    mcp: await McpTestClient.create(app, { headers: { authorization: `Bearer ${token}` } }),
  };
};

test('a fixed resource with a query or fragment is still that resource', async () => {
  const { app, mcp } = await as('user');

  for (const uri of ['config://app/settings?', 'config://app/settings?format=x'])
    expect(await mcp.readResource(uri).catch((e: McpTestError) => e.status)).toBe(403);

  expect(
    await mcp.readResource('config://app/settings;x/y').catch((e: McpTestError) => e.status),
  ).toBe(403);

  for (const uri of [
    'cfg://app/hidden?',
    'cfg://app/hidden?v=1',
    'cfg://app%2Fhidden?v=1',
    'cfg://app/hidden&r=1',
  ])
    expect(await mcp.readResource(uri).catch((e: McpTestError) => e.code)).toBe(-32602);

  expect((await mcp.readResource('config://app/other?format=x')).contents).toEqual([
    expect.objectContaining({ text: 'template:other' }),
  ]);
  await app.close();
});

test('a subscription under another spelling hears the update, once per spelling', async () => {
  const { app, mcp } = await as('user');
  const sub = await mcp.listen({
    resourceSubscriptions: [
      'notes://secre%74',
      'notes://secret',
      'notes://secret?v=1',
      'cfg://app/x?v=1',
    ],
  });

  // No template takes parameters under notes://, so `notes://secret?v=1` names nothing.
  expect(await sub.next()).toMatchObject({
    params: {
      notifications: {
        resourceSubscriptions: ['notes://secre%74', 'notes://secret', 'cfg://app/x?v=1'],
      },
    },
  });
  app.get(McpNotifier).resourceUpdated('notes://secret');

  const heard = [await sub.next(), await sub.next()].map(
    (m) => (m?.params as { uri?: string } | undefined)?.uri,
  );

  expect(heard.sort()).toEqual(['notes://secre%74', 'notes://secret']);
  // Through a template with parameters: matched on the template's URI as sent.
  app.get(McpNotifier).resourceUpdated('cfg://app/x?v=1');
  expect(await sub.next()).toMatchObject({ params: { uri: 'cfg://app/x?v=1' } });
  sub.close();
  await app.close();
});

test('a Blob in contents is sent as base64', async () => {
  const { app, mcp } = await as('user');

  expect((await mcp.readResource('bin://blob')).contents).toEqual([
    { uri: 'bin://blob', blob: btoa('hi') },
  ]);
  await app.close();
});

const events: string[] = [];

@Injectable()
class Slow {
  @Tool()
  async slow() {
    events.push('started');
    await Bun.sleep(100);
    events.push('finished');

    return 'done';
  }
}

@Injectable()
class Db {
  onApplicationShutdown() {
    events.push('db-closed');
  }
}

@Module({
  imports: [McpModule.forRoot({ name: 'x', version: '1', path: false })],
  providers: [Slow, Db],
})
class StdioModule {}

test('closing a stdio app waits for a call still running, and answers it', async () => {
  const ctx = await Bunavel.createApplicationContext(StdioModule, { logger: false });
  const lines: string[] = [];
  let push!: (text: string) => void;
  const input = new ReadableStream<Uint8Array>({
    start(controller) {
      push = (text) => controller.enqueue(new TextEncoder().encode(text));
    },
  });

  void ctx.get(McpStdio).listen({ input, write: (line: string) => lines.push(line) });
  push(
    `${JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'slow',
        arguments: {},
        _meta: {
          'io.modelcontextprotocol/protocolVersion': '2026-07-28',
          'io.modelcontextprotocol/clientCapabilities': {},
        },
      },
    })}\n`,
  );

  for (let i = 0; i < 100 && !events.includes('started'); i++) await Bun.sleep(5);

  // A complete line with no newline yet is not run once the app is closing.
  push(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'slow' } }));
  await ctx.close();
  expect(events).toEqual(['started', 'finished', 'db-closed']);
  expect(lines.map((l) => JSON.parse(l).id)).toEqual([1]);
});
