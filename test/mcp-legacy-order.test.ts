// 2025-era stdio sessions with a slow, async `filter`: subscribe and unsubscribe keep their
// order, a cancelled one has no effect, notifications name the URI as subscribed, and a
// subscription made before `initialize` is live.
import { expect, test } from 'bun:test';
import { Bunavel, Injectable, Module } from 'bunavel';
import { McpModule, McpNotifier, McpStdio, Resource, ResourceTemplate } from 'bunavel/mcp';

let slowFirst = false;

@Injectable()
class Notes {
  @Resource({ uri: 'notes://open' })
  open() {
    return 'open';
  }

  @Resource({ uri: 'notes://other' })
  other() {
    return 'other';
  }

  @ResourceTemplate({ uriTemplate: 'notes://{id}{?v}' })
  note({ id }: { id: string }) {
    return id;
  }
}

@Module({
  imports: [
    McpModule.forRoot({
      name: 'x',
      version: '1',
      filter: async () => {
        if (slowFirst) {
          slowFirst = false;
          await Bun.sleep(150);
        }

        return {};
      },
    }),
  ],
  providers: [Notes],
})
class AppModule {}

const session = async () => {
  const ctx = await Bunavel.createApplicationContext(AppModule, { logger: false });
  const lines: Array<Record<string, unknown>> = [];
  let push!: (text: string) => void;
  const input = new ReadableStream<Uint8Array>({
    start(controller) {
      push = (text) => controller.enqueue(new TextEncoder().encode(text));
    },
  });

  void ctx.get(McpStdio).listen({ input, write: (line: string) => lines.push(JSON.parse(line)) });

  const write = (...messages: Array<Record<string, unknown>>) =>
    push(messages.map((m) => `${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`).join(''));
  const settle = async (ms = 250) => Bun.sleep(ms);

  const initialize = async () => {
    write({
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'c', version: '1' },
      },
    });
    write({ method: 'notifications/initialized' });
    await settle(30);
  };

  const updates = () => lines.filter((l) => l.method === 'notifications/resources/updated');
  const ids = () => lines.filter((l) => 'id' in l && l.id !== 1).map((l) => l.id);

  return { ctx, write, settle, initialize, updates, ids };
};

const cancel = (requestId: number) => ({
  method: 'notifications/cancelled',
  params: { requestId },
});

test('a cancelled subscribe behind a slow one does not let an unsubscribe overtake it', async () => {
  const s = await session();

  await s.initialize();
  slowFirst = true;
  s.write(
    { id: 2, method: 'resources/subscribe', params: { uri: 'notes://open' } },
    { id: 3, method: 'resources/subscribe', params: { uri: 'notes://other' } },
    cancel(3),
    { id: 4, method: 'resources/unsubscribe', params: { uri: 'notes://open' } },
  );
  await s.settle();
  expect(s.ids()).toEqual([2, 4]);

  s.ctx.get(McpNotifier).resourceUpdated('notes://open');
  s.ctx.get(McpNotifier).resourceUpdated('notes://other');
  await s.settle(30);
  expect(s.updates()).toEqual([]);
  await s.ctx.close();
});

test('a subscribe cancelled while its view is slow has no effect and no answer', async () => {
  const s = await session();

  await s.initialize();
  slowFirst = true;
  s.write({ id: 2, method: 'resources/subscribe', params: { uri: 'notes://open' } });
  // Cancelled while its view is being worked out, not before its turn.
  await Bun.sleep(50);
  s.write(cancel(2), { id: 3, method: 'resources/unsubscribe', params: { uri: 'notes://open' } });
  await s.settle();
  expect(s.ids()).toEqual([3]);

  s.ctx.get(McpNotifier).resourceUpdated('notes://open');
  await s.settle(30);
  expect(s.updates()).toEqual([]);
  await s.ctx.close();
});

test('an update is named as the client subscribed to it', async () => {
  const s = await session();

  await s.initialize();
  s.write({ id: 2, method: 'resources/subscribe', params: { uri: 'notes://open?v=1' } });
  await s.settle(30);
  s.ctx.get(McpNotifier).resourceUpdated('notes://open');
  // Named as subscribed, the update is heard too.
  s.ctx.get(McpNotifier).resourceUpdated('notes://open?v=1');
  await s.settle(30);
  expect(s.updates()).toEqual([
    expect.objectContaining({ params: { uri: 'notes://open?v=1' } }),
    expect.objectContaining({ params: { uri: 'notes://open?v=1' } }),
  ]);
  await s.ctx.close();
});

test('a subscription made before initialize is notified once initialized', async () => {
  const s = await session();

  s.write({ id: 2, method: 'resources/subscribe', params: { uri: 'notes://open' } });
  await s.settle(30);
  s.write({ method: 'notifications/initialized' });
  await s.settle(30);
  s.ctx.get(McpNotifier).resourceUpdated('notes://open');
  await s.settle(30);
  expect(s.updates()).toHaveLength(1);
  await s.ctx.close();
});

test('a second listen() starts a fresh session', async () => {
  const ctx = await Bunavel.createApplicationContext(AppModule, { logger: false });
  const stdio = ctx.get(McpStdio);
  const init = {
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'c', version: '1' },
    },
  };
  const initialized = { jsonrpc: '2.0', method: 'notifications/initialized' };
  const subscribe = {
    jsonrpc: '2.0',
    id: 2,
    method: 'resources/subscribe',
    params: { uri: 'notes://open' },
  };

  await stdio.listen({
    input: new Blob([
      [init, initialized, subscribe].map((m) => `${JSON.stringify(m)}\n`).join(''),
    ]).stream(),
    write: () => {},
  });

  const lines: Array<Record<string, unknown>> = [];
  let push!: (text: string) => void;
  const input = new ReadableStream<Uint8Array>({
    start(controller) {
      push = (text) => controller.enqueue(new TextEncoder().encode(text));
    },
  });

  void stdio.listen({ input, write: (line: string) => lines.push(JSON.parse(line)) });
  push(`${JSON.stringify(init)}\n${JSON.stringify(initialized)}\n`);
  await Bun.sleep(30);
  ctx.get(McpNotifier).resourceUpdated('notes://open');
  await Bun.sleep(30);
  expect(lines.filter((l) => l.method === 'notifications/resources/updated')).toEqual([]);
  await ctx.close();
});
