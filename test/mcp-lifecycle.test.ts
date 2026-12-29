// When primitives are compiled and enhancers initialized, request scopes in batches, and how
// subscriptions and stdio sessions start and end.
import { expect, spyOn, test } from 'bun:test';
import { Bunavel, Injectable, inject, Module, Scope, UseGuards, type CanActivate } from 'bunavel';
import { McpModule, McpNotifier, McpRegistry, McpStdio, Resource, Tool } from 'bunavel/mcp';
import { McpTestClient } from 'bunavel/mcp/testing';

class DenyAll implements CanActivate {
  canActivate() {
    return false;
  }
}

test('primitives registered early still get global guards set before init()', async () => {
  @Injectable()
  class Tools {
    private readonly registry = inject(McpRegistry);

    onModuleInit() {
      this.registry.registerTool({ name: 'early' }, () => 'early');
    }

    @Tool() decorated() {
      return 'decorated';
    }
  }
  @Module({ imports: [McpModule.forRoot({ name: 'x', version: '1' })], providers: [Tools] })
  class AppModule {}

  const app = await Bunavel.create(AppModule);

  app.useGlobalGuards(new DenyAll());
  await app.init();

  const mcp = await McpTestClient.create(app);

  for (const name of ['decorated', 'early'])
    expect(await mcp.callTool(name)).toMatchObject({
      isError: true,
      content: [{ text: 'Forbidden' }],
    });

  await app.close();
});

test('an enhancer used only by primitives has its async hooks awaited, once each', async () => {
  const calls: string[] = [];

  class Connected implements CanActivate {
    ready = false;

    async onModuleInit() {
      calls.push('init');
      await Bun.sleep(10);
      this.ready = true;
    }

    onApplicationBootstrap() {
      calls.push('bootstrap');
    }

    canActivate() {
      return this.ready;
    }
  }

  @Injectable()
  class Tools {
    @Tool()
    @UseGuards(Connected)
    guarded() {
      return 'ok';
    }
  }
  @Module({ imports: [McpModule.forRoot({ name: 'x', version: '1' })], providers: [Tools] })
  class AppModule {}

  const app = await Bunavel.create(AppModule);

  await app.init();
  expect((await (await McpTestClient.create(app)).callTool('guarded')).content).toEqual([
    { type: 'text', text: 'ok' },
  ]);
  expect(calls).toEqual(['init', 'bootstrap']);
  await app.close();
});

test('a 2025-03-26 batch runs request-scoped providers', async () => {
  @Injectable({ scope: Scope.REQUEST })
  class PerRequest {
    readonly id = crypto.randomUUID();
  }

  @Injectable({ scope: Scope.REQUEST })
  class Tools {
    private readonly per = inject(PerRequest);

    @Tool() who() {
      return this.per.id;
    }
  }
  @Module({
    imports: [McpModule.forRoot({ name: 'x', version: '1' })],
    providers: [Tools, PerRequest],
  })
  class AppModule {}

  const app = await Bunavel.create(AppModule);

  await app.init();

  const mcp = await McpTestClient.create(app, { era: 'legacy', protocolVersion: '2025-03-26' });
  const res = await mcp.post(
    [1, 2].map((id) => ({
      jsonrpc: '2.0',
      id,
      method: 'tools/call',
      params: { name: 'who', arguments: {} },
    })),
    { 'mcp-protocol-version': '2025-03-26' },
  );
  const [a, b] = (await res.json()) as Array<{
    result: { isError?: boolean; content: Array<{ text: string }> };
  }>;

  expect(a!.result.isError).toBeUndefined();
  // One HTTP request, one scope.
  expect(a!.result.content[0]!.text).toBe(b!.result.content[0]!.text);
  await app.close();
});

test('subscriptions skip resources the filter hides', async () => {
  @Injectable()
  class Resources {
    @Resource({ uri: 'public://feed' }) feed() {
      return 'feed';
    }

    @Resource({ uri: 'secret://report' }) report() {
      return 'report';
    }
  }
  @Module({
    imports: [
      McpModule.forRoot({
        name: 'x',
        version: '1',
        filter: (all) => ({ resources: all.resources.filter((r) => !r.uri.startsWith('secret:')) }),
      }),
    ],
    providers: [Resources],
  })
  class AppModule {}

  const app = await Bunavel.create(AppModule);

  await app.init();

  const sub = await (
    await McpTestClient.create(app)
  ).listen({ resourceSubscriptions: ['public://feed', 'secret://report'] });

  expect(await sub.next()).toMatchObject({
    params: { notifications: { resourceSubscriptions: ['public://feed'] } },
  });
  app.get(McpNotifier).resourceUpdated('secret://report');
  app.get(McpNotifier).resourceUpdated('public://feed');
  expect(await sub.next()).toMatchObject({ params: { uri: 'public://feed' } });
  sub.close();
  await app.close();
});

test('stdio: a reused id is refused, and app.close() ends subscriptions', async () => {
  @Module({ imports: [McpModule.forRoot({ name: 'x', version: '1', path: false })] })
  class AppModule {}

  const app = await Bunavel.createApplicationContext(AppModule, { logger: false });
  const lines: Array<Record<string, unknown>> = [];
  let push!: (message: object) => void;
  const input = new ReadableStream<Uint8Array>({
    start(controller) {
      push = (message) =>
        controller.enqueue(new TextEncoder().encode(`${JSON.stringify(message)}\n`));
    },
  });
  const done = app
    .get(McpStdio)
    .listen({ input, write: (line: string) => lines.push(JSON.parse(line)) });
  const meta = {
    'io.modelcontextprotocol/protocolVersion': '2026-07-28',
    'io.modelcontextprotocol/clientCapabilities': {},
  };
  const listen = {
    jsonrpc: '2.0',
    id: 1,
    method: 'subscriptions/listen',
    params: { _meta: meta, notifications: { toolsListChanged: true } },
  };

  push(listen);
  push(listen);
  await Bun.sleep(20);
  expect(lines.filter((m) => m.method === 'notifications/subscriptions/acknowledged')).toHaveLength(
    1,
  );
  expect(lines.find((m) => m.id === 1)).toMatchObject({ error: { code: -32600 } });

  const quiet = spyOn(console, 'error').mockImplementation(() => {});

  await app.close();
  quiet.mockRestore();
  await done;
  // The subscription's final result.
  expect(lines.at(-1)).toMatchObject({ id: 1, result: { resultType: 'complete' } });
});
