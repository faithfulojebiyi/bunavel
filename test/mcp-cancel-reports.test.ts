// What a client leaving reports. Its own abort is no unhandled error, even when a `filter`
// rejects with it; a real failure after it still is. An unrelated TimeoutError a cancelled
// tool throws is that tool's failure: its filter answers it.
import { afterEach, expect, test } from 'bun:test';
import { Bunavel, Catch, Injectable, Module, UseFilters } from 'bunavel';
import { type McpExecutionContext, McpModule, McpStdio, Resource, Tool } from 'bunavel/mcp';

// Closed after each test, even one whose assertion failed.
const opened: Array<{ close(): Promise<unknown> }> = [];

afterEach(async () => {
  await Promise.all(opened.splice(0).map((app) => app.close()));
});

let started = 0;
let filtering = 0;
let filtered: unknown[] = [];

@Catch()
class Recorder {
  catch(error: unknown) {
    filtered.push(error);

    return 'recorded';
  }
}

const aborted = (ctx: McpExecutionContext) =>
  new Promise((resolve) => ctx.signal.addEventListener('abort', resolve, { once: true }));

@Injectable()
class Notes {
  @Tool()
  @UseFilters(Recorder)
  async timedOut(_: unknown, ctx: McpExecutionContext) {
    started++;
    await aborted(ctx);

    throw new DOMException('the upstream timed out', 'TimeoutError');
  }

  @Resource({ uri: 'notes://broken' })
  async broken(_: unknown, ctx: McpExecutionContext) {
    started++;
    await aborted(ctx);

    throw new TypeError('a real bug');
  }
}

const until = async (ready: () => boolean) => {
  for (let i = 0; i < 400 && !ready(); i++) await Bun.sleep(5);

  expect(ready()).toBe(true);
};

const meta = {
  'io.modelcontextprotocol/protocolVersion': '2026-07-28',
  'io.modelcontextprotocol/clientCapabilities': {},
};

const post = (
  app: { handle: (path: string, init: RequestInit) => Promise<Response> },
  signal: AbortSignal,
  method: string,
  params: Record<string, unknown> = {},
  name?: string,
) =>
  app.handle('/mcp', {
    method: 'POST',
    signal,
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': '2026-07-28',
      'mcp-method': method,
      ...(name && { 'mcp-name': name }),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: { ...params, _meta: meta } }),
  });

test("a filter that rejects with the client's leaving reports nothing", async () => {
  @Module({
    imports: [
      McpModule.forRoot({
        name: 'x',
        version: '1',
        filter: (_, serving) => {
          filtering++;

          const gone = serving.http?.req.signal;

          return new Promise((_resolve, reject) =>
            gone?.addEventListener('abort', () => reject(gone.reason), { once: true }),
          );
        },
      }),
    ],
    providers: [Notes],
  })
  class AppModule {}

  const app = await Bunavel.create(AppModule);

  opened.push(app);
  const errors: unknown[] = [];

  app.onUnhandledError = (error) => errors.push(error);
  await app.init();

  filtering = 0;

  const leave = new AbortController();
  const res = post(app, leave.signal, 'tools/list');

  await until(() => filtering === 1);
  leave.abort();
  await res.catch(() => {});
  await Bun.sleep(20);

  expect(errors).toEqual([]);
  await app.close();
});

test("a resource's real failure after the client left is reported", async () => {
  @Module({ imports: [McpModule.forRoot({ name: 'x', version: '1' })], providers: [Notes] })
  class AppModule {}

  started = 0;

  const app = await Bunavel.create(AppModule);

  opened.push(app);
  const errors: unknown[] = [];

  app.onUnhandledError = (error) => errors.push(error);
  await app.init();

  const leave = new AbortController();
  const res = post(
    app,
    leave.signal,
    'resources/read',
    { uri: 'notes://broken' },
    'notes://broken',
  );

  await until(() => started === 1);
  leave.abort();
  await res.catch(() => {});
  await until(() => errors.length === 1);

  expect(errors[0]).toBeInstanceOf(TypeError);
  await app.close();
});

test("a cancelled tool's unrelated TimeoutError reaches its filter", async () => {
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
  write({ id: 2, method: 'tools/call', params: { name: 'timedOut', arguments: {} } });
  await until(() => started === 1);
  write({ method: 'notifications/cancelled', params: { requestId: 2 } });
  await until(() => filtered.length === 1);

  expect((filtered[0] as DOMException).name).toBe('TimeoutError');
  await ctx.close();
});
