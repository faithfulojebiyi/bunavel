// HTTP edges: close() waits for work an interceptor's deadline cut loose, and that deadline
// isn't reported; a listen whose client already left isn't kept; Host and Origin headers that
// only parse to an allowed hostname are refused; a wildcard allow-list entry fails at boot.
import { afterEach, expect, spyOn, test } from 'bun:test';
import {
  Bunavel,
  type ConfiguresMiddleware,
  type Context,
  type InterceptorNext,
  Injectable,
  type Middleware,
  type MiddlewareConsumer,
  Module,
  type Next,
  UseInterceptors,
} from 'bunavel';
import { RequestScope } from '../packages/core/src';
import { McpModule, type McpModuleOptions, Resource, Tool } from 'bunavel/mcp';
import { McpDispatcher } from '../packages/mcp/src/protocol/mcp-dispatcher';
import { McpHttpHandler } from '../packages/mcp/src/transport/http-handler';

const opened: Array<{ close(): Promise<unknown> }> = [];

afterEach(async () => {
  await Promise.all(opened.splice(0).map((app) => app.close()));
});

let finished = false;

class Deadline {
  intercept(_ctx: unknown, next: InterceptorNext) {
    return next({ signal: AbortSignal.timeout(15) });
  }
}

@Injectable()
class Notes {
  @Tool()
  @UseInterceptors(Deadline)
  async slow() {
    await Bun.sleep(150);
    finished = true;

    return 'late';
  }

  @Resource({ uri: 'notes://slow' })
  @UseInterceptors(Deadline)
  async slowRead() {
    await Bun.sleep(150);

    return 'late';
  }
}

/** Middleware that opens a request scope, as request-scoped middleware does. */
@Injectable()
class Scoped implements Middleware {
  use(ctx: Context, next: Next) {
    ctx._scope ??= new RequestScope(ctx);

    return next();
  }
}

const boot = async (http?: McpModuleOptions['http'], scoped = false) => {
  @Module({
    imports: [McpModule.forRoot({ name: 'x', version: '1', http })],
    providers: [Notes, Scoped],
  })
  class AppModule implements ConfiguresMiddleware {
    configure(consumer: MiddlewareConsumer) {
      if (scoped) consumer.apply(Scoped).forRoutes('*');
    }
  }

  const app = await Bunavel.create(AppModule);

  opened.push(app);
  await app.init();

  return app;
};

const meta = {
  'io.modelcontextprotocol/protocolVersion': '2026-07-28',
  'io.modelcontextprotocol/clientCapabilities': {},
};

const request = (method: string, params: Record<string, unknown>, extra: RequestInit = {}) => ({
  method: 'POST',
  ...extra,
  headers: {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    'mcp-protocol-version': '2026-07-28',
    'mcp-method': method,
    ...(method === 'tools/call' && { 'mcp-name': params.name as string }),
    ...(method === 'resources/read' && { 'mcp-name': params.uri as string }),
    ...(extra.headers as Record<string, string>),
  },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: { ...params, _meta: meta } }),
});

test("close() waits for a tool's work its deadline cut loose, and the deadline isn't reported", async () => {
  finished = false;

  const app = await boot();
  const errors: unknown[] = [];

  app.onUnhandledError = (error) => errors.push(error);

  // A tool's 5xx is reported through the dispatcher (logged, or onUnhandledError).
  const report = spyOn(app.get(McpDispatcher), 'report');
  const res = await app.handle('/mcp', request('tools/call', { name: 'slow', arguments: {} }));
  const body = (await res.json()) as { result: { isError?: boolean } };

  expect(body.result.isError).toBe(true);
  expect(finished).toBe(false);
  await app.close();

  expect(finished).toBe(true);
  expect(errors).toEqual([]);
  expect(report).not.toHaveBeenCalled();
});

test('a streamed answer under request-scoped middleware: close() still waits', async () => {
  finished = false;

  const app = await boot({ responseMode: 'sse' }, true);
  const res = await app.handle('/mcp', request('tools/call', { name: 'slow', arguments: {} }));

  expect(await res.text()).toContain('isError');
  expect(finished).toBe(false);
  await app.close();

  expect(finished).toBe(true);
});

test("a resource's deadline is answered as one, and not reported", async () => {
  const app = await boot();
  const report = spyOn(app.get(McpDispatcher), 'report');
  const res = await app.handle('/mcp', request('resources/read', { uri: 'notes://slow' }));
  const body = (await res.json()) as { error: { message: string } };

  expect(body.error.message).toBe('The operation was aborted');
  expect(report).not.toHaveBeenCalled();
});

// Its view isn't started for an aborted request, and listen() checks again before keeping it.
test('a listen whose client already left is not kept', async () => {
  const app = await boot();
  const gone = new AbortController();

  gone.abort();
  await app
    .handle(
      '/mcp',
      request(
        'subscriptions/listen',
        { notifications: { toolsListChanged: true } },
        { signal: gone.signal },
      ),
    )
    .catch(() => {});

  expect(app.get(McpHttpHandler)['subscriptions'].size).toBe(0);
});

test('a Host or Origin header that only parses to an allowed hostname is refused', async () => {
  const app = await boot({ allowedHosts: ['localhost'], allowedOrigins: ['localhost', 'ext-id'] });
  const list = (headers: Record<string, string>) =>
    app.handle('/mcp', request('tools/list', {}, { headers })).then((r) => r.status);

  expect(await list({ host: 'localhost:3000' })).toBe(200);
  expect(await list({ host: 'evil.com@localhost' })).toBe(403);
  expect(await list({ host: 'localhost', origin: 'http://localhost:5173' })).toBe(200);
  expect(await list({ host: 'localhost', origin: 'http://evil.com@localhost' })).toBe(403);
  expect(await list({ host: 'localhost', origin: 'http://localhost/path' })).toBe(403);
  expect(await list({ host: 'localhost.', origin: 'http://localhost.' })).toBe(200);
  // A browser extension's origin names its id.
  expect(await list({ host: 'localhost', origin: 'chrome-extension://ext-id' })).toBe(200);
  // An opaque origin only with a `null` entry.
  expect(await list({ host: 'localhost', origin: 'null' })).toBe(403);
});

test('an opaque origin is allowed by a null entry', async () => {
  const app = await boot({ allowedOrigins: ['null'] });
  const res = await app.handle('/mcp', request('tools/list', {}, { headers: { origin: 'null' } }));

  expect(res.status).toBe(200);
});

test('a wildcard allow-list entry fails at boot', async () => {
  for (const http of [{ allowedOrigins: ['*'] }, { allowedHosts: ['*.example.com'] }])
    await expect(boot(http)).rejects.toThrow(/exact hostnames/);
});

test('an allow list that is no array of hostnames fails at boot', async () => {
  for (const http of [{ allowedOrigins: '*' }, { allowedHosts: [1] }])
    await expect(boot(http as never)).rejects.toThrow(/must be an array of hostnames/);
});

test('the null entry allows no host called null', async () => {
  const app = await boot({ allowedOrigins: ['null'] });
  const res = await app.handle(
    '/mcp',
    request('tools/list', {}, { headers: { origin: 'http://null' } }),
  );

  expect(res.status).toBe(403);
});
