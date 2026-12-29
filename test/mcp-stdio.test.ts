// McpStdio: newline-delimited JSON-RPC, both eras, cancellation and notifications.
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { Bunavel, Module, type StandaloneApplicationContext } from 'bunavel';
import { McpModule, McpNotifier, McpStdio } from 'bunavel/mcp';
import { Notes } from './fixtures/mcp-notes';

@Module({
  imports: [McpModule.forRoot({ name: 'notes', version: '1.0.0', path: false })],
  providers: [Notes],
})
class AppModule {}

let app: StandaloneApplicationContext;

beforeAll(async () => {
  app = await Bunavel.createApplicationContext(AppModule, { logger: false });
});
afterAll(() => app.close());

/** A stdio session over in-memory streams. */
function session() {
  const lines: Array<Record<string, unknown>> = [];
  let push!: (text: string) => void;
  let end!: () => void;
  const input = new ReadableStream<Uint8Array>({
    start(controller) {
      push = (text) => controller.enqueue(new TextEncoder().encode(text));
      end = () => controller.close();
    },
  });
  const stdio = app.get(McpStdio);
  const done = stdio.listen({ input, write: (line: string) => lines.push(JSON.parse(line)) });
  const send = (message: object) => push(`${JSON.stringify(message)}\n`);

  const waitFor = async (pred: (m: Record<string, unknown>) => boolean) => {
    for (let i = 0; i < 100; i++) {
      const found = lines.find(pred);

      if (found) return found;

      await Bun.sleep(5);
    }

    throw new Error(`no matching line in ${JSON.stringify(lines)}`);
  };

  return { lines, send, push, end, done, waitFor };
}

test('a 2025-era session: initialize, calls, list_changed and resource subscriptions', async () => {
  const s = session();

  s.send({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'c', version: '1' },
    },
  });
  expect(await s.waitFor((m) => m.id === 1)).toMatchObject({
    result: {
      protocolVersion: '2025-06-18',
      serverInfo: { name: 'notes' },
      capabilities: { resources: { subscribe: true, listChanged: true } },
    },
  });
  s.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  s.send({
    jsonrpc: '2.0',
    id: 2,
    method: 'tools/call',
    params: { name: 'add', arguments: { a: 1, b: 1 } },
  });
  expect(await s.waitFor((m) => m.id === 2)).toMatchObject({
    result: { structuredContent: { sum: 2 } },
  });

  s.send({ jsonrpc: '2.0', id: 3, method: 'resources/subscribe', params: { uri: 'notes://1' } });
  await s.waitFor((m) => m.id === 3);
  app.get(McpNotifier).resourceUpdated('notes://1');
  app.get(McpNotifier).resourceUpdated('notes://2');
  app.get(McpNotifier).toolsChanged();
  await s.waitFor((m) => m.method === 'notifications/tools/list_changed');
  expect(s.lines.filter((m) => m.method === 'notifications/resources/updated')).toEqual([
    { jsonrpc: '2.0', method: 'notifications/resources/updated', params: { uri: 'notes://1' } },
  ]);

  s.push('{not json\n');
  expect(
    await s.waitFor((m) => (m.error as { code?: number } | undefined)?.code === -32700),
  ).toMatchObject({ id: null });
  s.end();
  await s.done;
});

test('a 2026-07-28 session: envelopes, listen and cancellation', async () => {
  const s = session();
  const meta = {
    'io.modelcontextprotocol/protocolVersion': '2026-07-28',
    'io.modelcontextprotocol/clientCapabilities': {},
  };

  s.send({ jsonrpc: '2.0', id: 'd', method: 'server/discover', params: { _meta: meta } });
  expect(await s.waitFor((m) => m.id === 'd')).toMatchObject({
    result: { supportedVersions: ['2026-07-28'], resultType: 'complete' },
  });

  s.send({
    jsonrpc: '2.0',
    id: 'bad',
    method: 'tools/list',
    params: { _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' } },
  });
  expect(await s.waitFor((m) => m.id === 'bad')).toMatchObject({ error: { code: -32602 } });

  s.send({
    jsonrpc: '2.0',
    id: 'l',
    method: 'subscriptions/listen',
    params: { _meta: meta, notifications: { toolsListChanged: true } },
  });
  await s.waitFor((m) => m.method === 'notifications/subscriptions/acknowledged');
  app.get(McpNotifier).toolsChanged();
  expect(await s.waitFor((m) => m.method === 'notifications/tools/list_changed')).toMatchObject({
    params: { _meta: { 'io.modelcontextprotocol/subscriptionId': 'l' } },
  });
  s.send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 'l' } });
  await Bun.sleep(10);
  const before = s.lines.length;

  app.get(McpNotifier).toolsChanged();
  await Bun.sleep(10);
  expect(s.lines.length).toBe(before);
  s.end();
  await s.done;
});
