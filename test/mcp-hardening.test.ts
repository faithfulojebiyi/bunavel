// Output schemas on strings, frozen results, error reporting, CORS on the metadata, batch
// limits, a throwing filter, version checks, cursors, route info and stdio id reuse.
import { afterAll, beforeAll, expect, spyOn, test } from 'bun:test';
import { type Application, Bunavel, Injectable, Module } from 'bunavel';
import {
  type McpExecutionContext,
  McpModule,
  McpNotifier,
  McpStdio,
  Resource,
  Tool,
} from 'bunavel/mcp';
import { McpTestClient, type McpTestError } from 'bunavel/mcp/testing';
import { z } from 'zod';

const FROZEN = Object.freeze({ contents: Object.freeze([{ uri: 'frozen://x', text: 'x' }]) });
let lastMethod: string | undefined;

@Injectable()
class Primitives {
  @Tool({ outputSchema: z.string() })
  greet() {
    return 'hello';
  }

  @Tool()
  explode(): string {
    throw new Error('db exploded');
  }

  @Tool()
  where(_: unknown, ctx: McpExecutionContext) {
    lastMethod = ctx.http?.route.method;

    return 'here';
  }

  @Tool({ outputSchema: z.object({ sum: z.number() }) })
  leaky() {
    return { sum: 3, passwordHash: 'secret' };
  }

  @Tool()
  burst(_: unknown, ctx: McpExecutionContext) {
    for (let i = 1; i <= 3000; i++) ctx.reportProgress(i, 3000);

    return 'done';
  }

  @Tool()
  wait(_: unknown, ctx: McpExecutionContext) {
    return new Promise((_resolve, reject) =>
      ctx.signal.addEventListener('abort', () => reject(ctx.signal.reason)),
    );
  }

  @Resource({ uri: 'frozen://x', cache: { ttlMs: 1000 } })
  frozen() {
    return FROZEN;
  }
}

@Module({
  imports: [
    McpModule.forRoot({
      name: 'x',
      version: '1',
      pageSize: 1,
      filter: (_, serving) => {
        if (serving.http?.req.headers.get('x-boom')) throw new Error('filter failed');

        return {};
      },
      http: { maxBatchSize: 2, keepAliveMs: 0 },
    }),
  ],
  providers: [Primitives],
})
class AppModule {}

let app: Application;

beforeAll(async () => {
  app = await Bunavel.create(AppModule);
  await app.init();
});
afterAll(() => app.close());

const LEGACY = {
  'content-type': 'application/json',
  accept: 'application/json, text/event-stream',
  'mcp-protocol-version': '2025-03-26',
};
const rpc = (id: number, method: string, params: object = {}) => ({
  jsonrpc: '2.0',
  id,
  method,
  params,
});
const post = (body: unknown, headers: Record<string, string> = LEGACY) =>
  app.handle('/mcp', { method: 'POST', headers, body: JSON.stringify(body) });

test('a tool with a string output schema answers with structured content', async () => {
  const result = await (await McpTestClient.create(app)).callTool('greet');

  expect(result).toMatchObject({ structuredContent: 'hello', content: [{ text: 'hello' }] });
  expect(result.isError).toBeUndefined();
});

test('a frozen resource result is read with its cache hint', async () => {
  const result = await (await McpTestClient.create(app)).readResource('frozen://x');

  expect(result.contents).toEqual([{ uri: 'frozen://x', text: 'x' }]);
  expect(result).toMatchObject({ ttlMs: 1000 });
});

test('an unexpected error over HTTP reaches onUnhandledError', async () => {
  const seen: unknown[] = [];
  const original = app.onUnhandledError;

  app.onUnhandledError = (error) => seen.push(error);

  try {
    const result = await (await McpTestClient.create(app)).callTool('explode');

    expect(result).toMatchObject({ isError: true, content: [{ text: 'Internal server error' }] });
    expect(seen).toEqual([expect.objectContaining({ message: 'db exploded' })]);
  } finally {
    app.onUnhandledError = original;
  }
});

test('a throwing filter is answered with a JSON-RPC internal error', async () => {
  const quiet = spyOn(console, 'error').mockImplementation(() => {});

  try {
    const res = await post(rpc(3, 'tools/list'), { ...LEGACY, 'x-boom': '1' });

    expect(await res.json()).toEqual({
      jsonrpc: '2.0',
      id: 3,
      error: { code: -32603, message: 'Internal server error' },
    });
  } finally {
    quiet.mockRestore();
  }
});

test('a batch larger than maxBatchSize is refused', async () => {
  const res = await post([rpc(1, 'ping'), rpc(2, 'ping'), rpc(3, 'ping')]);

  expect(res.status).toBe(400);
  expect(await res.json()).toMatchObject({ error: { code: -32600 } });
  expect((await post([rpc(1, 'ping'), rpc(2, 'ping')])).status).toBe(200);
});

test('initialize in a batch does not waive the version check for the rest', async () => {
  const init = rpc(1, 'initialize', {
    protocolVersion: '2025-03-26',
    capabilities: {},
    clientInfo: { name: 'c', version: '1' },
  });

  expect(
    (await post([init, rpc(2, 'tools/list')], { ...LEGACY, 'mcp-protocol-version': 'bogus' }))
      .status,
  ).toBe(400);
  expect((await post(init, { ...LEGACY, 'mcp-protocol-version': 'bogus' })).status).toBe(200);
});

test('a version that is not a date is unsupported, not modern', async () => {
  const res = await post(rpc(1, 'tools/list'), { ...LEGACY, 'mcp-protocol-version': 'zzz' });

  expect(res.status).toBe(400);
  expect(await res.text()).toContain('Unsupported protocol version: zzz');
});

test('a cursor that is not an offset is refused', async () => {
  const mcp = await McpTestClient.create(app);

  for (const cursor of ['', '!!!', Buffer.from('1e0').toString('base64url')])
    expect(await mcp.request('tools/list', { cursor }).catch((e: McpTestError) => e.code)).toBe(
      -32602,
    );
});

test('route info names POST whatever the first request was', async () => {
  const fresh = await Bunavel.create(AppModule);

  await fresh.init();
  await fresh.handle('/mcp', { method: 'GET', headers: { accept: 'text/event-stream' } });
  await (await McpTestClient.create(fresh)).callTool('where');
  expect(lastMethod).toBe('POST');
  await fresh.close();
});

test('stdio refuses a 2025-era id still in use, even in one chunk', async () => {
  const ctx = await Bunavel.createApplicationContext(AppModule, { logger: false });
  const lines: Array<Record<string, unknown>> = [];
  let push!: (text: string) => void;
  const input = new ReadableStream<Uint8Array>({
    start(controller) {
      push = (text) => controller.enqueue(new TextEncoder().encode(text));
    },
  });

  void ctx.get(McpStdio).listen({ input, write: (line: string) => lines.push(JSON.parse(line)) });
  push(
    `${JSON.stringify(rpc(1, 'initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'c', version: '1' } }))}\n`,
  );

  for (let i = 0; i < 100 && lines.length === 0; i++) await Bun.sleep(5);

  push(`${JSON.stringify(rpc(7, 'tools/list'))}\n${JSON.stringify(rpc(7, 'tools/list'))}\n`);

  for (let i = 0; i < 100 && lines.length < 3; i++) await Bun.sleep(5);

  const sevens = lines.filter((l) => l.id === 7);

  expect(sevens).toHaveLength(2);
  expect(sevens.filter((l) => 'error' in l)).toEqual([
    expect.objectContaining({ error: expect.objectContaining({ code: -32600 }) }),
  ]);
  await ctx.close();
});

test('a burst of progress does not cut a call off', async () => {
  const result = await (
    await McpTestClient.create(app)
  ).callTool('burst', {}, { progressToken: 'p' });

  expect(result.content).toEqual([{ type: 'text', text: 'done' }]);
});

test('a burst of updates reaches a reading subscriber', async () => {
  const sub = await (
    await McpTestClient.create(app)
  ).listen({ resourceSubscriptions: ['frozen://x'] });

  await sub.next();

  for (let i = 0; i < 1500; i++) app.get(McpNotifier).resourceUpdated('frozen://x');

  for (let i = 0; i < 1500; i++)
    expect(await sub.next()).toMatchObject({ method: 'notifications/resources/updated' });

  sub.close();
});

test('a cancelled call is not an unhandled error', async () => {
  const seen: unknown[] = [];
  const original = app.onUnhandledError;
  const quiet = spyOn(console, 'error').mockImplementation(() => {});
  // stdout may carry the stdio protocol: nothing about a cancel is written there.
  const stdout = [spyOn(console, 'log'), spyOn(console, 'debug'), spyOn(console, 'info')];
  const controller = new AbortController();

  app.onUnhandledError = (error) => seen.push(error);

  try {
    const res = app.handle('/mcp', {
      method: 'POST',
      headers: LEGACY,
      body: JSON.stringify(rpc(2, 'tools/call', { name: 'wait', arguments: {} })),
      signal: controller.signal,
    });

    await Bun.sleep(20);
    controller.abort();
    await res.catch(() => {});
    await Bun.sleep(20);
    expect(seen).toEqual([]);

    for (const spy of stdout) expect(spy).not.toHaveBeenCalled();
  } finally {
    app.onUnhandledError = original;
    quiet.mockRestore();

    for (const spy of stdout) spy.mockRestore();
  }
});

test('a throwing filter in a batch is answered with an array', async () => {
  const quiet = spyOn(console, 'error').mockImplementation(() => {});

  try {
    const res = await post([rpc(1, 'tools/list')], { ...LEGACY, 'x-boom': '1' });

    expect(await res.json()).toEqual([
      { jsonrpc: '2.0', id: 1, error: { code: -32603, message: 'Internal server error' } },
    ]);
  } finally {
    quiet.mockRestore();
  }
});

test('fields the output schema does not declare are not sent', async () => {
  const result = await (await McpTestClient.create(app)).callTool('leaky');

  expect(result.structuredContent).toEqual({ sum: 3 });
  expect(JSON.stringify(result)).not.toContain('secret');
});

test('allowedOrigins entries may be full origins', async () => {
  const { checkOrigin } = await import('../packages/mcp/src/transport/origin-check');
  const req = (origin: string) => new Request('http://localhost/mcp', { headers: { origin } });
  const options = { allowedOrigins: ['https://app.example.com:8443'] };

  expect(checkOrigin(req('https://app.example.com'), options)).toBeUndefined();
  expect(checkOrigin(req('https://evil.example.com'), options)).toContain('Forbidden');
  // Built in-process, with no Host header: the URL's host stands in.
  expect(
    checkOrigin(new Request('http://localhost/mcp'), { allowedHosts: ['localhost'] }),
  ).toBeUndefined();
  expect(checkOrigin(new Request('http://[::1]/mcp'), { allowedHosts: ['::1'] })).toBeUndefined();
});

test('result-shaped data and recursive 2025-era schemas', async () => {
  const { toCallToolResult } = await import('../packages/mcp/src/protocol/results');
  const { wrapOutputSchema } = await import('../packages/mcp/src/protocol/output-schema');

  expect(toCallToolResult({ content: [] }, true)).toMatchObject({
    structuredContent: { content: [] },
  });
  expect(toCallToolResult({ content: [] }, false)).toEqual({ content: [] });

  const wrapped = wrapOutputSchema({
    type: 'array',
    items: { $ref: '#/$defs/Node' },
    $defs: {
      Node: { type: 'object', properties: { children: { $ref: '#' }, default: { $ref: '#' } } },
    },
  });

  expect(wrapped).toMatchObject({
    $defs: {
      Node: {
        properties: {
          children: { $ref: '#/properties/result' },
          default: { $ref: '#/properties/result' },
        },
      },
    },
  });
  expect(
    wrapOutputSchema({ $ref: '#/$defs/Out', $defs: { Out: { type: 'object', properties: {} } } }),
  ).toBeUndefined();
});
