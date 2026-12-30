// A call the server's close cancels mid-method, by any route (@CancelOnDisconnect's next(), a
// method rejecting with its signal's reason, an interceptor throwing its own error): answered
// as closing, never by an exception filter. Over HTTP, a client that leaves while a slow
// `filter` works out the view isn't waited for.
import { afterEach, expect, test } from 'bun:test';
import {
  Bunavel,
  CancelOnDisconnect,
  Catch,
  type InterceptorNext,
  Injectable,
  Module,
  UseFilters,
  UseInterceptors,
} from 'bunavel';
import { type McpExecutionContext, McpModule, McpStdio, Tool } from 'bunavel/mcp';

// Closed after each test, even one whose assertion failed.
const opened: Array<{ close(): Promise<unknown> }> = [];

afterEach(async () => {
  await Promise.all(opened.splice(0).map((app) => app.close()));
});

let started = 0;
let filtered = 0;
let hold: Promise<void> | undefined;
let viewing = 0;

@Catch()
class All {
  catch() {
    filtered++;

    return 'filtered-value';
  }
}

class PassThrough {
  intercept(_ctx: unknown, next: InterceptorNext) {
    return next();
  }
}

class GiveUp {
  async intercept(_ctx: unknown, next: InterceptorNext) {
    try {
      return await next();
    } catch (error) {
      // Caused by the cancellation: still the cancellation.
      throw new Error('gave up', { cause: error });
    }
  }
}

/** Waits until the call is aborted, then rejects with its reason. */
const untilAborted = (ctx: McpExecutionContext) => {
  started++;

  return new Promise((_, reject) =>
    ctx.signal.addEventListener('abort', () => reject(ctx.signal.reason), { once: true }),
  );
};

@Injectable()
class Notes {
  @Tool()
  @CancelOnDisconnect()
  @UseInterceptors(PassThrough)
  @UseFilters(All)
  watched(_: unknown, ctx: McpExecutionContext) {
    return untilAborted(ctx);
  }

  @Tool()
  @UseFilters(All)
  plain(_: unknown, ctx: McpExecutionContext) {
    return untilAborted(ctx);
  }

  @Tool()
  @UseFilters(All)
  async forwarded(_: unknown, ctx: McpExecutionContext) {
    // Its own controller: the AbortError it throws doesn't carry the call's reason.
    const inner = new AbortController();

    ctx.signal.addEventListener('abort', () => inner.abort(), { once: true });
    await untilAborted(ctx).catch(() => {});
    inner.signal.throwIfAborted();
  }

  @Tool()
  @UseFilters(All)
  async library(_: unknown, ctx: McpExecutionContext) {
    // A client library's own abort error: a plain Error named AbortError, no cause.
    await untilAborted(ctx).catch(() => {});

    throw Object.assign(new Error('The user aborted a request.'), { name: 'AbortError' });
  }

  @Tool()
  @UseFilters(All)
  raced(_: unknown, ctx: McpExecutionContext) {
    // Promise.any of two aborted requests: an AggregateError of the reason and an AbortError.
    const aborted = new Promise((_resolve, reject) =>
      ctx.signal.addEventListener('abort', () => reject(ctx.signal.reason), { once: true }),
    );
    const fetchLike = aborted.catch(() => {
      throw Object.assign(new Error('aborted'), { name: 'AbortError' });
    });

    started++;

    return Promise.any([aborted, fetchLike]);
  }

  @Tool()
  @UseFilters(All)
  async broken(_: unknown, ctx: McpExecutionContext) {
    await untilAborted(ctx).catch(() => {});

    throw new TypeError('a real bug');
  }

  @Tool()
  @UseInterceptors(GiveUp)
  retried(_: unknown, ctx: McpExecutionContext) {
    return untilAborted(ctx);
  }
}

@Module({
  imports: [
    McpModule.forRoot({
      name: 'x',
      version: '1',
      filter: async () => {
        viewing++;
        await hold;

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

const closing = { error: { message: 'Internal error: the server is closing' }, filtered: 0 };
// A real bug thrown after the close is no cancellation: its filter answers it.
const bug = { result: { content: [{ type: 'text', text: 'filtered-value' }] }, filtered: 1 };
const cases = {
  watched: closing,
  plain: closing,
  retried: closing,
  forwarded: closing,
  library: closing,
  raced: closing,
  broken: bug,
};

for (const [name, expected] of Object.entries(cases))
  test(`the server's close mid-method (${name})`, async () => {
    started = 0;
    filtered = 0;
    hold = undefined;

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
    const answer = (id: number) => lines.find((l) => l.id === id);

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
    await until(() => answer(1) !== undefined);
    write({ id: 2, method: 'tools/call', params: { name, arguments: {} } });
    await until(() => started === 1);
    await ctx.close();
    await until(() => answer(2) !== undefined);

    const { filtered: count, ...reply } = expected;

    expect(answer(2)).toMatchObject(reply);
    expect(filtered).toBe(count);
  });

test('HTTP: a client that leaves while the filter works out the view is not waited for', async () => {
  const gate = Promise.withResolvers<void>();

  hold = gate.promise;
  viewing = 0;

  const app = await Bunavel.create(AppModule);

  opened.push(app);

  try {
    await app.init();

    const leave = new AbortController();
    const meta = {
      'io.modelcontextprotocol/protocolVersion': '2026-07-28',
      'io.modelcontextprotocol/clientCapabilities': {},
    };
    const res = app.handle('/mcp', {
      method: 'POST',
      signal: leave.signal,
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': '2026-07-28',
        'mcp-method': 'tools/list',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/list',
        params: { _meta: meta },
      }),
    });

    await until(() => viewing === 1);
    leave.abort();

    const settled = await Promise.race([
      res.then(() => 'answered'),
      Bun.sleep(1000).then(() => 'waiting'),
    ]);

    expect(settled).toBe('answered');
  } finally {
    gate.resolve();
    hold = undefined;
    await app.close();
  }
});
