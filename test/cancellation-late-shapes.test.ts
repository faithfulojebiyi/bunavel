// The shapes a late rejection after an abort can take without a log line: a client library's
// own AbortError, a Promise.any AggregateError of aborts, a cancellation wrapped more than
// once. A real failure in the same shapes is still reported.
import { afterEach, expect, test } from 'bun:test';
import {
  Bunavel,
  Controller,
  Get,
  Module,
  UseInterceptors,
  type Application,
  type Context,
  type Ctx,
  type Interceptor,
  type InterceptorNext,
} from 'bunavel';

const apps: Application[] = [];

afterEach(async () => {
  while (apps.length) await apps.pop()!.close();
});

/** Cuts the rest of the chain loose after 15ms (answered 503, not reported). */
class Deadline implements Interceptor {
  intercept(_ctx: Context, next: InterceptorNext) {
    return next({ signal: AbortSignal.timeout(15) });
  }
}

const library = () =>
  Object.assign(new Error('The user aborted a request.'), { name: 'AbortError' });

const shapes: Record<string, (reason: unknown) => unknown> = {
  library,
  any: (reason) => new AggregateError([reason, library()]),
  wrapped: (reason) => new Error('outer', { cause: new Error('inner', { cause: reason }) }),
  bug: () => new TypeError('a real bug'),
  'any with a bug': (reason) => new AggregateError([reason, new TypeError('a real bug')]),
  // A failure of its own that wraps an unrelated timeout: still a failure.
  'wrapped timeout of its own': () =>
    new Error('charge failed', { cause: new DOMException('timed out', 'TimeoutError') }),
  // An AggregateError's own cause doesn't excuse the bug among its errors.
  'any with a bug and a cause': (reason) =>
    new AggregateError([reason, new TypeError('a real bug')], 'failed', { cause: reason }),
  'malformed any': () => Object.assign(new AggregateError([]), { errors: 'not a list' }),
};

const reported = new Set([
  'bug',
  'any with a bug',
  'wrapped timeout of its own',
  'any with a bug and a cause',
  'malformed any',
]);

for (const [name, shape] of Object.entries(shapes))
  test(`a late ${name} after the abort is ${reported.has(name) ? '' : 'not '}reported`, async () => {
    @Controller('/late')
    @UseInterceptors(Deadline)
    class Late {
      @Get('/')
      async handler(ctx: Ctx<'/'>) {
        await new Promise((resolve) =>
          ctx.signal.addEventListener('abort', resolve, { once: true }),
        );

        throw shape(ctx.signal.reason);
      }
    }
    @Module({ controllers: [Late] })
    class AppModule {}

    const app = await Bunavel.create(AppModule);
    const errors: unknown[] = [];

    apps.push(app);
    app.onUnhandledError = (error) => errors.push(error);
    expect((await app.handle('/late')).status).toBe(503);
    await Bun.sleep(30);

    expect(errors).toHaveLength(reported.has(name) ? 1 : 0);
  });
