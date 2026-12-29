// A fixed resource is never served by a template under another spelling of its URI: its scopes
// apply, and one `filter` hides stays hidden. Plus stdio shutdown waiting for held work.
import { expect, test } from 'bun:test';
import { Bunavel, inject, Injectable, Module, Scope, UseInterceptors } from 'bunavel';
import {
  type AuthInfo,
  McpModule,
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

  @Resource({ uri: 'db://main/users:admin' })
  admins() {
    return 'fixed:admins';
  }

  @ResourceTemplate({ uriTemplate: 'config://{+path}' })
  any({ path }: { path: string }) {
    return `template:${path}`;
  }

  @ResourceTemplate({ uriTemplate: 'db://main/{table}' })
  table({ table }: { table: string }) {
    return `template:${table}`;
  }
}

@Module({
  imports: [
    McpModule.forRoot({
      name: 'x',
      version: '1',
      auth: { verifier: Verifier, resource: RESOURCE, authorizationServers: ['https://a.example'] },
      filter: (all, serving) =>
        serving.authInfo?.token === 'admin'
          ? {}
          : { resources: all.resources.filter((r) => r.uri !== 'db://main/users:admin') },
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

test('a reserved escape of a scoped fixed resource is challenged, not served by a template', async () => {
  const { app, mcp } = await as('user');

  for (const uri of ['config://app/settings', 'config://app%2Fsettings'])
    expect(await mcp.readResource(uri).catch((e: McpTestError) => e.status)).toBe(403);

  expect((await mcp.readResource('config://other')).contents).toEqual([
    expect.objectContaining({ text: 'template:other' }),
  ]);
  await app.close();

  const admin = await as('admin');

  expect((await admin.mcp.readResource('config://app%2Fsettings')).contents).toEqual([
    expect.objectContaining({ text: 'fixed:settings' }),
  ]);
  await admin.app.close();
});

test('a fixed resource the filter hides is not readable through a template', async () => {
  const { app, mcp } = await as('user');

  for (const uri of ['db://main/users:admin', 'db://main/users%3Aadmin'])
    expect(await mcp.readResource(uri).catch((e: McpTestError) => e.code)).toBe(-32602);

  expect((await mcp.readResource('db://main/orders')).contents).toEqual([
    expect.objectContaining({ text: 'template:orders' }),
  ]);
  await app.close();

  const admin = await as('admin');

  expect((await admin.mcp.readResource('db://main/users%3Aadmin')).contents).toEqual([
    expect.objectContaining({ text: 'fixed:admins' }),
  ]);
  await admin.app.close();
});

const events: string[] = [];

@Injectable({ scope: Scope.REQUEST })
class Connection {
  onRequestDestroy() {
    events.push('destroyed');
  }
}

class Deadline {
  intercept(_ctx: unknown, next: (options?: { signal?: AbortSignal }) => unknown) {
    return next({ signal: AbortSignal.timeout(20) });
  }
}

@Injectable({ scope: Scope.REQUEST })
class Slow {
  readonly conn = inject(Connection);

  @UseInterceptors(Deadline)
  @Tool()
  async slow() {
    await Bun.sleep(150);
    events.push('finished');

    return 'late';
  }
}

@Module({
  imports: [McpModule.forRoot({ name: 'x', version: '1', path: false })],
  providers: [Slow, Connection],
})
class StdioModule {}

test('closing a stdio app waits for a scope still holding work', async () => {
  const ctx = await Bunavel.createApplicationContext(StdioModule, { logger: false });
  const lines: unknown[] = [];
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

  for (let i = 0; i < 100 && lines.length === 0; i++) await Bun.sleep(5);

  await ctx.close();
  expect(events).toEqual(['finished', 'destroyed']);
});
