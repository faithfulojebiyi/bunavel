// A fragment doesn't route around a fixed resource, a 2025-era unsubscribe drops what subscribe
// added, a shadowed template is warned about, and stdio shutdown follows shutdownTimeout.
import { expect, spyOn, test } from 'bun:test';
import { Bunavel, Injectable, Module } from 'bunavel';
import {
  McpModule,
  McpNotifier,
  McpRegistry,
  McpStdio,
  Resource,
  ResourceTemplate,
  Tool,
} from 'bunavel/mcp';
import { McpTestClient, type McpTestError } from 'bunavel/mcp/testing';

@Injectable()
class Notes {
  @Resource({ uri: 'notes://open' })
  open() {
    return 'fixed:open';
  }

  @Resource({ uri: 'search://items' })
  items() {
    return 'fixed:items';
  }

  @ResourceTemplate({ uriTemplate: 'notes://{id}{?v}' })
  note({ id }: { id: string }) {
    return `template:${id}`;
  }

  @ResourceTemplate({ uriTemplate: 'frag://{id}{#f}' })
  frag({ id }: { id: string }) {
    return `template:${id}`;
  }

  @Resource({ uri: 'frag://secret' })
  secret() {
    return 'fixed:secret';
  }

  @Resource({ uri: 'list://all' })
  all() {
    return 'fixed:all';
  }

  @Resource({ uri: 'list://all?tag=secret' })
  secretTag() {
    return 'fixed:secret-tag';
  }

  @ResourceTemplate({ uriTemplate: 'list://all?tag={tag}{#f}' })
  tagged({ tag }: { tag: string }) {
    return `template:${tag}`;
  }

  @Resource({ uri: 'q://item?id=secret' })
  queried() {
    return 'fixed:queried';
  }

  @ResourceTemplate({ uriTemplate: 'q://{+path}' })
  qpath({ path }: { path: string }) {
    return `template:${path}`;
  }

  @ResourceTemplate({ uriTemplate: 'search://items{?q}' })
  search() {
    return 'template:search';
  }

  @Tool()
  async stuck() {
    await Bun.sleep(3000);

    return 'late';
  }
}

@Module({
  imports: [
    McpModule.forRoot({
      name: 'x',
      version: '1',
      filter: (all) => ({
        resources: all.resources.filter(
          (r) => !['frag://secret', 'q://item?id=secret', 'list://all?tag=secret'].includes(r.uri),
        ),
      }),
    }),
  ],
  providers: [Notes],
})
class AppModule {}

test('a fragment does not route around a hidden fixed resource', async () => {
  const app = await Bunavel.create(AppModule);

  await app.init();

  const mcp = await McpTestClient.create(app);

  for (const uri of [
    'frag://secret',
    'frag://secret#x',
    'q://item?id=secret#x',
    'list://all?tag=secret#x',
  ])
    expect(await mcp.readResource(uri).catch((e: McpTestError) => e.code)).toBe(-32602);

  expect((await mcp.readResource('frag://other#x')).contents).toEqual([
    expect.objectContaining({ text: 'template:other' }),
  ]);
  // A template with `?` in its own text takes those URIs.
  expect((await mcp.readResource('list://all?tag=work#x')).contents).toEqual([
    expect.objectContaining({ text: 'template:work' }),
  ]);
  await app.close();
});

test('a template a fixed resource shadows is warned about at boot', async () => {
  const spies = (['warn', 'error', 'log', 'info'] as const).map((m) =>
    spyOn(console, m).mockImplementation(() => {}),
  );
  const app = await Bunavel.create(AppModule);

  await app.init();

  const said = spies.flatMap((s) => s.mock.calls.map((c) => c.map(String).join(' '))).join('\n');

  for (const spy of spies) spy.mockRestore();

  expect(said).toContain('"search://items{?q}"');
  expect(said).not.toContain('"notes://{id}{?v}"');
  await app.close();
});

const stdio = async (shutdownTimeout?: number) => {
  const ctx = await Bunavel.createApplicationContext(AppModule, { logger: false });

  if (shutdownTimeout !== undefined) ctx.shutdownTimeout = shutdownTimeout;

  const lines: Array<Record<string, unknown>> = [];
  let push!: (text: string) => void;
  let end!: () => void;
  const input = new ReadableStream<Uint8Array>({
    start(controller) {
      push = (text) => controller.enqueue(new TextEncoder().encode(text));
      end = () => controller.close();
    },
  });
  const listening = ctx
    .get(McpStdio)
    .listen({ input, write: (line: string) => lines.push(JSON.parse(line)) });

  const send = async (message: Record<string, unknown>) => {
    const before = lines.length;

    push(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);

    if ('id' in message && message.method !== 'tools/call')
      for (let i = 0; i < 200 && lines.length === before; i++) await Bun.sleep(5);
  };

  return { ctx, lines, send, push, end, listening };
};

test('a 2025-era unsubscribe drops a subscription made with a parameter tail', async () => {
  const { ctx, lines, send } = await stdio();

  await send({
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'c', version: '1' },
    },
  });
  await send({ method: 'notifications/initialized' });
  await send({ id: 2, method: 'resources/subscribe', params: { uri: 'notes://open?v=1' } });
  expect(lines.at(-1)).toEqual({ jsonrpc: '2.0', id: 2, result: {} });

  ctx.get(McpNotifier).resourceUpdated('notes://open');
  await Bun.sleep(20);
  expect(lines.at(-1)).toMatchObject({ method: 'notifications/resources/updated' });

  // Another spelling of the same URI unsubscribes it.
  await send({ id: 3, method: 'resources/unsubscribe', params: { uri: 'notes://ope%6E?v=1' } });

  const count = lines.length;

  ctx.get(McpNotifier).resourceUpdated('notes://open');
  await Bun.sleep(20);
  expect(lines.length).toBe(count);
  await ctx.close();
});

test('an unsubscribe sent right after its subscribe runs after it', async () => {
  const { ctx, lines, send, push } = await stdio();

  await send({
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'c', version: '1' },
    },
  });
  await send({ method: 'notifications/initialized' });
  push(
    [
      { jsonrpc: '2.0', id: 2, method: 'resources/subscribe', params: { uri: 'notes://open' } },
      { jsonrpc: '2.0', id: 3, method: 'resources/unsubscribe', params: { uri: 'notes://open' } },
    ]
      .map((m) => `${JSON.stringify(m)}\n`)
      .join(''),
  );

  for (let i = 0; i < 100 && lines.length < 3; i++) await Bun.sleep(5);

  expect(lines.slice(1).map((l) => l.id)).toEqual([2, 3]);
  ctx.get(McpNotifier).resourceUpdated('notes://open');
  await Bun.sleep(20);
  expect(lines).toHaveLength(3);
  await ctx.close();
});

test('stdio shutdown waits for a stuck call only as long as shutdownTimeout', async () => {
  const { ctx, send } = await stdio(200);

  await send({
    id: 9,
    method: 'tools/call',
    params: {
      name: 'stuck',
      arguments: {},
      _meta: {
        'io.modelcontextprotocol/protocolVersion': '2026-07-28',
        'io.modelcontextprotocol/clientCapabilities': {},
      },
    },
  });
  await Bun.sleep(20);

  const started = performance.now();

  await ctx.close();

  const took = performance.now() - started;

  expect(took).toBeGreaterThanOrEqual(150);
  expect(took).toBeLessThan(1500);
});

test('listen() returns at the shutdown cap when the input ended before close()', async () => {
  const { ctx, send, end, listening } = await stdio(200);

  await send({
    id: 9,
    method: 'tools/call',
    params: {
      name: 'stuck',
      arguments: {},
      _meta: {
        'io.modelcontextprotocol/protocolVersion': '2026-07-28',
        'io.modelcontextprotocol/clientCapabilities': {},
      },
    },
  });
  await Bun.sleep(20);
  end();
  await Bun.sleep(20);
  await ctx.close();

  const done = await Promise.race([listening.then(() => true), Bun.sleep(1000).then(() => false)]);

  expect(done).toBe(true);
});

test('a malformed request is answered under its own id', async () => {
  const { ctx, lines, send } = await stdio();

  await send({ id: 7, method: 'tools/call', params: [1] });
  expect(lines.at(-1)).toMatchObject({ id: 7, error: { code: -32600 } });
  await ctx.close();
});

test('a failed boot keeps its first error, and drops no registered primitive on retry', async () => {
  @Module({ imports: [McpModule.forRoot({ name: 'x', version: '1' })] })
  class Bare {}

  const app = await Bunavel.create(Bare);
  const registry = app.get(McpRegistry);

  registry.registerTool({ name: 'a' }, () => 'a');
  registry.registerTool({ name: 'a' }, () => 'a');
  registry.registerTool({ name: 'c' }, () => 'c');

  const first = await registry.ensureExplored().catch((e: Error) => e.message);
  const again = await registry.ensureExplored().catch((e: Error) => e.message);

  expect(first).toContain('declared twice');
  expect(again).toBe(first);
});
