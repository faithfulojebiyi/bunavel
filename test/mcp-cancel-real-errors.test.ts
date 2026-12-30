// The other side of cancellation: a real failure of a cancelled call still reaches its filters
// and the log; a reporter that throws for an abandoned view is no unhandled rejection; a
// 2025-03-26 batch whose view fails answers every request in it.
import { afterEach, expect, spyOn, test } from 'bun:test';
import { Bunavel, Catch, Injectable, Module, UseFilters } from 'bunavel';
import { type McpExecutionContext, McpModule, McpStdio, Tool } from 'bunavel/mcp';
import { McpTestClient } from 'bunavel/mcp/testing';
import { causedByAbort, settledUnlessAborted } from '../packages/mcp/src/utils/settled-within';

// Closed after each test, even one whose assertion failed.
const opened: Array<{ close(): Promise<unknown> }> = [];

afterEach(async () => {
  await Promise.all(opened.splice(0).map((app) => app.close()));
});

let started = 0;
let filtered: unknown[] = [];

@Catch()
class Recorder {
  catch(error: unknown) {
    filtered.push(error);

    return 'recorded';
  }
}

@Injectable()
class Notes {
  @Tool()
  @UseFilters(Recorder)
  async broken(_: unknown, ctx: McpExecutionContext) {
    started++;
    await new Promise((resolve) => ctx.signal.addEventListener('abort', resolve, { once: true }));

    throw new TypeError('a real bug');
  }
}

const until = async (ready: () => boolean) => {
  for (let i = 0; i < 400 && !ready(); i++) await Bun.sleep(5);

  expect(ready()).toBe(true);
};

test("a cancelled call's real failure still reaches its filter", async () => {
  @Module({ imports: [McpModule.forRoot({ name: 'x', version: '1' })], providers: [Notes] })
  class AppModule {}

  started = 0;
  filtered = [];

  const ctx = await Bunavel.createApplicationContext(AppModule, { logger: false });

  opened.push(ctx);
  const lines: Array<Record<string, unknown>> = [];
  let push!: (text: string) => void;
  const input = new ReadableStream<Uint8Array>({
    start(controller) {
      push = (text) => controller.enqueue(new TextEncoder().encode(text));
    },
  });
  const write = (message: Record<string, unknown>) =>
    push(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);

  void ctx.get(McpStdio).listen({ input, write: (line: string) => lines.push(JSON.parse(line)) });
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
  await until(() => lines.some((l) => l.id === 1));
  write({ id: 2, method: 'tools/call', params: { name: 'broken', arguments: {} } });
  await until(() => started === 1);
  write({ method: 'notifications/cancelled', params: { requestId: 2 } });
  await until(() => filtered.length === 1);

  expect(filtered[0]).toBeInstanceOf(TypeError);
  await ctx.close();
});

test('a reporter that throws for an abandoned view is no unhandled rejection', async () => {
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => unhandled.push(reason);

  process.on('unhandledRejection', onUnhandled);

  try {
    const work = Promise.withResolvers<void>();
    const leave = new AbortController();
    const raced = settledUnlessAborted(
      () => work.promise,
      leave.signal,
      () => {
        throw new Error('reporter failed');
      },
    );

    leave.abort();
    await expect(raced).rejects.toBeDefined();
    work.reject(new Error('filter failed'));

    const aborted = new AbortController();

    aborted.abort();
    await expect(
      settledUnlessAborted(
        () => Promise.reject(new Error('late')),
        aborted.signal,
        () => {
          throw new Error('reporter failed');
        },
      ),
    ).rejects.toBeDefined();
    await Bun.sleep(20);

    expect(unhandled).toEqual([]);
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
});

test('work for an already-aborted signal is not started', async () => {
  const aborted = new AbortController();
  let begun = false;

  aborted.abort();
  await expect(
    settledUnlessAborted(() => {
      begun = true;
    }, aborted.signal),
  ).rejects.toBe(aborted.signal.reason);

  expect(begun).toBe(false);
});

test('causedByAbort: the shapes a cancellation takes, and the failures that only look like one', () => {
  const reason = new Error('cancelled');
  const bug = new TypeError('a real bug');

  expect(causedByAbort(new Error('wrapped', { cause: reason }), reason)).toBe(true);
  expect(causedByAbort(new AggregateError([reason, reason]), reason)).toBe(true);
  // A null reason is still the reason.
  expect(causedByAbort(null, null)).toBe(true);
  // The AggregateError's own cause doesn't excuse the bug among its errors.
  expect(causedByAbort(new AggregateError([reason, bug], 'm', { cause: reason }), reason)).toBe(
    false,
  );
  expect(causedByAbort(Object.assign(new AggregateError([]), { errors: 'x' }), reason)).toBe(false);
  expect(causedByAbort(new DOMException('slow', 'TimeoutError'), reason)).toBe(false);
});

test('a 2025-03-26 batch whose view fails answers every request in it', async () => {
  let down = false;

  @Module({
    imports: [
      McpModule.forRoot({
        name: 'x',
        version: '1',
        filter: () => {
          if (down) throw new Error('filter down');

          return {};
        },
      }),
    ],
    providers: [Notes],
  })
  class Failing {}

  const app = await Bunavel.create(Failing);

  opened.push(app);

  await app.init();

  const quiet = spyOn(console, 'error').mockImplementation(() => {});

  try {
    const mcp = await McpTestClient.create(app, { era: 'legacy', protocolVersion: '2025-03-26' });

    down = true;

    const res = await mcp.post(
      [1, 2, 3].map((id) => ({ jsonrpc: '2.0', id, method: 'tools/list', params: {} })),
      { 'mcp-protocol-version': '2025-03-26' },
    );
    const answers = (await res.json()) as Array<{ id: number; error?: unknown }>;

    expect(answers.map((a) => a.id)).toEqual([1, 2, 3]);
    expect(answers.every((a) => a.error !== undefined)).toBe(true);
  } finally {
    quiet.mockRestore();
    await app.close();
  }
});
