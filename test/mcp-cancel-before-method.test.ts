// Calls cancelled while a slow `filter` works out their view, over stdio: a client's cancel
// never runs the method and gets no answer; the server's close never runs it and answers.
import { afterEach, expect, test } from 'bun:test';
import { Bunavel, Catch, Injectable, Module, UseFilters } from 'bunavel';
import { McpModule, McpStdio, Resource, Tool } from 'bunavel/mcp';

// Closed after each test, even one whose assertion failed.
const opened: Array<{ close(): Promise<unknown> }> = [];

afterEach(async () => {
  await Promise.all(opened.splice(0).map((app) => app.close()));
});

let gate: PromiseWithResolvers<void> | undefined;
let viewing = 0;
let ran = 0;
let filtered = 0;

@Catch()
class All {
  catch() {
    filtered++;

    return 'filtered-value';
  }
}

@Injectable()
class Notes {
  @Tool()
  del() {
    ran++;

    return 'deleted';
  }

  @Tool()
  @UseFilters(All)
  guarded() {
    ran++;

    return 'ran';
  }

  @Resource({ uri: 'notes://open' })
  open() {
    return 'open';
  }
}

@Module({
  imports: [
    McpModule.forRoot({
      name: 'x',
      version: '1',
      filter: async () => {
        viewing++;
        await gate?.promise;

        return {};
      },
    }),
  ],
  providers: [Notes],
})
class AppModule {}

const until = async (ready: () => boolean) => {
  for (let i = 0; i < 400 && !ready(); i++) await Bun.sleep(5);

  expect(ready()).toBe(true);
};

const MODERN = {
  'io.modelcontextprotocol/protocolVersion': '2026-07-28',
  'io.modelcontextprotocol/clientCapabilities': {},
};

const session = async () => {
  gate = undefined;
  viewing = 0;
  ran = 0;
  filtered = 0;

  const ctx = await Bunavel.createApplicationContext(AppModule, { logger: false });

  opened.push(ctx);
  const lines: Array<Record<string, unknown>> = [];
  let push!: (text: string) => void;
  const input = new ReadableStream<Uint8Array>({
    start(controller) {
      push = (text) => controller.enqueue(new TextEncoder().encode(text));
    },
  });
  const write = (...messages: Array<Record<string, unknown>>) =>
    push(messages.map((m) => `${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`).join(''));
  const answer = (id: number) => lines.find((l) => l.id === id);

  void ctx.get(McpStdio).listen({ input, write: (line: string) => lines.push(JSON.parse(line)) });
  write(
    {
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'c', version: '1' },
      },
    },
    { method: 'notifications/initialized' },
  );
  await until(() => answer(1) !== undefined);

  /** Holds every view from now on, until the returned function releases them. */
  const hold = () => {
    gate = Promise.withResolvers<void>();
    viewing = 0;

    return gate.resolve;
  };

  return { ctx, write, answer, hold };
};

const cancel = (requestId: number) => ({
  method: 'notifications/cancelled',
  params: { requestId },
});

for (const era of ['legacy', 'modern'] as const)
  test(`${era}: a call cancelled while its view is worked out never runs`, async () => {
    const s = await session();
    const release = s.hold();
    const params = { name: 'del', arguments: {}, ...(era === 'modern' && { _meta: MODERN }) };

    s.write({ id: 2, method: 'tools/call', params });
    await until(() => viewing === 1);
    s.write(cancel(2));
    // A ping read after the cancel: once its view starts, the cancel has landed.
    s.write({ id: 99, method: 'ping' });
    await until(() => viewing === 2);
    release();
    // A later call's answer: the cancelled one has had every chance to run by then.
    s.write({ id: 3, method: 'tools/list', params: era === 'modern' ? { _meta: MODERN } : {} });
    await until(() => s.answer(3) !== undefined);

    expect(ran).toBe(0);
    expect(s.answer(2)).toBeUndefined();
    await s.ctx.close();
  });

test("the server's close: a call waiting on its view never runs, and is answered", async () => {
  const s = await session();
  const release = s.hold();

  s.write({ id: 2, method: 'tools/call', params: { name: 'del', arguments: {} } });
  await until(() => viewing === 1);

  const closed = s.ctx.close();

  // The close has aborted the call by the time its view comes back.
  await until(() => s.ctx.get(McpStdio)['closed'] === true);
  release();
  await closed;
  await until(() => s.answer(2) !== undefined);

  expect(ran).toBe(0);
  expect(JSON.stringify(s.answer(2))).toContain('Internal error: the server is closing');
});

test("a cancelled call never reaches the tool's exception filters", async () => {
  const s = await session();
  const release = s.hold();

  // A client's cancel: no answer, and the catch-all filter isn't called with the abort.
  s.write({ id: 2, method: 'tools/call', params: { name: 'guarded', arguments: {} } });
  await until(() => viewing === 1);
  s.write(cancel(2));
  s.write({ id: 99, method: 'ping' });
  await until(() => viewing === 2);
  release();
  s.write({ id: 3, method: 'tools/list', params: {} });
  await until(() => s.answer(3) !== undefined);
  expect(s.answer(2)).toBeUndefined();

  // The server's close: answered as closing, never as the filter's value.
  const again = s.hold();

  s.write({ id: 4, method: 'tools/call', params: { name: 'guarded', arguments: {} } });
  await until(() => viewing === 1);

  const closed = s.ctx.close();

  await until(() => s.ctx.get(McpStdio)['closed'] === true);
  again();
  await closed;
  await until(() => s.answer(4) !== undefined);

  expect(JSON.stringify(s.answer(4))).toContain('Internal error: the server is closing');
  expect(JSON.stringify(s.answer(4))).not.toContain('filtered-value');
  expect({ ran, filtered }).toEqual({ ran: 0, filtered: 0 });
});

test("the server's close doesn't wait for a hanging filter on any request", async () => {
  const s = await session();
  const release = s.hold();

  s.write({ id: 2, method: 'tools/list', params: {} });
  await until(() => viewing === 1);
  await s.ctx.close();
  await until(() => s.answer(2) !== undefined);

  expect(s.answer(2)?.error).toMatchObject({ message: 'Internal error: the server is closing' });
  release();
});

test('subscribes the close cancelled are answered without waiting for a hanging filter', async () => {
  const s = await session();
  const release = s.hold();

  // 2 waits on its view, 3 is queued behind it: the filter never returns before the close.
  s.write(
    { id: 2, method: 'resources/subscribe', params: { uri: 'notes://open' } },
    { id: 3, method: 'resources/subscribe', params: { uri: 'notes://open' } },
  );
  await until(() => viewing === 1);
  await s.ctx.close();
  await until(() => s.answer(2) !== undefined && s.answer(3) !== undefined);

  for (const id of [2, 3])
    expect(s.answer(id)?.error).toMatchObject({
      message: 'Internal error: the server is closing',
    });

  release();
});
