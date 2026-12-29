// Calls cancelled inside their pipeline (an async guard), over stdio: they never reach their
// method or their exception filters; the server's close answers them as closing. An
// interceptor's own aborted attempt is not a cancelled call: its filters still see its error.
import { afterEach, expect, test } from 'bun:test';
import {
  Bunavel,
  Catch,
  type InterceptorNext,
  Injectable,
  Module,
  UseFilters,
  UseGuards,
  UseInterceptors,
} from 'bunavel';
import { McpModule, McpStdio, Tool } from 'bunavel/mcp';
import { McpTestClient } from 'bunavel/mcp/testing';

// Closed after each test, even one whose assertion failed.
const opened: Array<{ close(): Promise<unknown> }> = [];

afterEach(async () => {
  await Promise.all(opened.splice(0).map((app) => app.close()));
});

let gate: PromiseWithResolvers<void> | undefined;
let guarding = 0;
let ran = 0;
let filtered = 0;

class SlowGuard {
  async canActivate() {
    guarding++;
    await gate?.promise;

    return true;
  }
}

// A second guard: the checkpoint before it is the one that stops the call.
class FastGuard {
  canActivate() {
    return true;
  }
}

@Catch()
class All {
  catch() {
    filtered++;

    return 'filtered-value';
  }
}

class TooSlow extends Error {}

@Catch(TooSlow)
class SlowFallback {
  catch() {
    filtered++;

    return 'slow-fallback';
  }
}

/** Aborts its own attempt as too slow, then rethrows after a pause (the call stays live). */
class Deadline {
  async intercept(_ctx: unknown, next: InterceptorNext) {
    const attempt = new AbortController();
    const timer = setTimeout(() => attempt.abort(new TooSlow('too slow')), 10);

    try {
      return await next({ signal: attempt.signal });
    } catch (error) {
      await Bun.sleep(60);
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }
}

class Pause {
  async intercept(_ctx: unknown, next: InterceptorNext) {
    await Bun.sleep(30);

    return next();
  }
}

@Injectable()
class Notes {
  @Tool()
  @UseGuards(SlowGuard, FastGuard)
  @UseFilters(All)
  guarded() {
    ran++;

    return 'ran';
  }

  @Tool()
  @UseInterceptors(Deadline, Pause)
  @UseFilters(SlowFallback)
  deadline() {
    ran++;

    return 'ran';
  }
}

@Module({ imports: [McpModule.forRoot({ name: 'x', version: '1' })], providers: [Notes] })
class AppModule {}

const until = async (ready: () => boolean) => {
  for (let i = 0; i < 400 && !ready(); i++) await Bun.sleep(5);

  expect(ready()).toBe(true);
};

const session = async () => {
  gate = Promise.withResolvers<void>();
  guarding = 0;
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

  return { ctx, write, answer };
};

test("a client's cancel during an async guard: no answer, no filter, no method", async () => {
  const s = await session();

  s.write({ id: 2, method: 'tools/call', params: { name: 'guarded', arguments: {} } });
  await until(() => guarding === 1);
  s.write({ method: 'notifications/cancelled', params: { requestId: 2 } });
  // A ping read after the cancel: once it's answered, the cancel has landed.
  s.write({ id: 99, method: 'ping' });
  await until(() => s.answer(99) !== undefined);
  gate!.resolve();
  s.write({ id: 3, method: 'tools/list', params: {} });
  await until(() => s.answer(3) !== undefined);

  expect(s.answer(2)).toBeUndefined();
  expect({ ran, filtered }).toEqual({ ran: 0, filtered: 0 });
  await s.ctx.close();
});

test("the server's close during an async guard: answered as closing, never by the filter", async () => {
  const s = await session();

  s.write({ id: 2, method: 'tools/call', params: { name: 'guarded', arguments: {} } });
  await until(() => guarding === 1);

  const closed = s.ctx.close();

  await until(() => s.ctx.get(McpStdio)['closed'] === true);
  gate!.resolve();
  await closed;
  await until(() => s.answer(2) !== undefined);

  expect(s.answer(2)?.error).toMatchObject({ message: 'Internal error: the server is closing' });
  expect({ ran, filtered }).toEqual({ ran: 0, filtered: 0 });
});

test("an interceptor's own aborted attempt still reaches the filter, however late", async () => {
  ran = 0;
  filtered = 0;

  const app = await Bunavel.create(AppModule);

  opened.push(app);

  await app.init();

  const mcp = await McpTestClient.create(app);

  expect((await mcp.callTool('deadline', {})).content).toEqual([
    { type: 'text', text: 'slow-fallback' },
  ]);
  expect({ ran, filtered }).toEqual({ ran: 0, filtered: 1 });
  await app.close();
});
