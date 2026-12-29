// Edge cases: validation order, result shapes, stdio framing, URI normalization, completer
// names, the test client's timeouts, and how often `filter` runs.
import { expect, spyOn, test } from 'bun:test';
import { Bunavel, Injectable, Module, UseGuards, type CanActivate } from 'bunavel';
import { McpModule, McpNotifier, McpStdio, Prompt, Resource, Tool } from 'bunavel/mcp';
import { McpTestClient, type McpTestError } from 'bunavel/mcp/testing';
import { z } from 'zod';

class Deny implements CanActivate {
  canActivate() {
    return false;
  }
}

let lookups = 0;
let filters = 0;

@Injectable()
class Primitives {
  @Tool({
    inputSchema: z.object({
      id: z.string().refine(async (id) => (lookups++, id === 'known'), 'no such id'),
    }),
  })
  @UseGuards(Deny)
  secret() {
    return 'never';
  }

  @Tool()
  article() {
    return { id: 1, title: 't', content: ['para one', 'para two'] };
  }

  @Resource({ uri: 'https://Example.com/x' })
  page() {
    return 'page';
  }

  @Prompt({ argsSchema: z.object({ topic: z.string() }), complete: { topic: () => ['a'] } })
  about({ topic }: { topic: string }) {
    return topic;
  }
}

@Module({
  imports: [
    McpModule.forRoot({
      name: 'edge',
      version: '1',
      path: '/mcp',
      filter: () => (filters++, {}),
    }),
  ],
  providers: [Primitives],
})
class AppModule {}

const boot = async () => {
  const app = await Bunavel.create(AppModule);

  await app.init();

  return app;
};

test('arguments are validated after guards: a denied caller learns nothing', async () => {
  const app = await boot();
  const mcp = await McpTestClient.create(app);

  lookups = 0;

  for (const id of ['known', 'unknown'])
    expect(await mcp.callTool('secret', { id })).toMatchObject({
      isError: true,
      content: [{ text: 'Forbidden' }],
    });

  expect(lookups).toBe(0);
  await app.close();
});

test('an object with a content array of non-blocks is data, not a tool result', async () => {
  const app = await boot();
  const result = await (await McpTestClient.create(app)).callTool('article');

  expect(result.content).toEqual([
    {
      type: 'text',
      text: JSON.stringify({ id: 1, title: 't', content: ['para one', 'para two'] }),
    },
  ]);
  await app.close();
});

test('a fixed resource is read by its normalized URI too', async () => {
  const app = await boot();
  const mcp = await McpTestClient.create(app);

  expect((await mcp.readResource('https://example.com/x')).contents).toMatchObject([
    { text: 'page' },
  ]);
  await app.close();
});

test('a completer name inherited from Object.prototype is no completer', async () => {
  const app = await boot();
  const quiet = spyOn(console, 'error').mockImplementation(() => {});
  const mcp = await McpTestClient.create(app);

  expect(await mcp.complete({ prompt: 'about' }, { name: 'constructor', value: '' })).toMatchObject(
    {
      values: [],
    },
  );
  expect(quiet).not.toHaveBeenCalled();
  quiet.mockRestore();
  await app.close();
});

test('a legacy request runs filter once', async () => {
  const app = await boot();
  const mcp = await McpTestClient.create(app, { era: 'legacy' });

  filters = 0;
  await mcp.callTool('article');
  expect(filters).toBe(1);
  await app.close();
});

test('McpTestSubscription.next() after a timeout gets the next notification', async () => {
  const app = await boot();
  const sub = await (await McpTestClient.create(app)).listen({ toolsListChanged: true });

  await sub.next();
  await expect(sub.next(30)).rejects.toThrow('no MCP notification within 30ms');
  app.get(McpNotifier).toolsChanged();
  expect(await sub.next()).toMatchObject({ method: 'notifications/tools/list_changed' });
  sub.close();
  await app.close();
});

test('stdio answers what was read before stdin ended, and batches as one array', async () => {
  const app = await Bunavel.createApplicationContext(AppModule, { logger: false });
  const lines: unknown[] = [];
  const text = [
    { jsonrpc: '2.0', id: 1, method: 'tools/list' },
    [
      { jsonrpc: '2.0', id: 2, method: 'ping' },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 3, method: 'prompts/list' },
    ],
  ]
    .map((m) => `${JSON.stringify(m)}\n`)
    .join('');
  const input = new Response(text).body!;

  await app.get(McpStdio).listen({ input, write: (line: string) => lines.push(JSON.parse(line)) });
  expect(lines).toContainEqual(
    expect.objectContaining({
      id: 1,
      result: expect.objectContaining({ tools: expect.any(Array) }),
    }),
  );

  const batch = lines.find(Array.isArray) as Array<{ id: number }>;

  expect(batch.map((m) => m.id).sort()).toEqual([2, 3]);
  await app.close();
});

test('stdio over a real pipe answers before exiting', async () => {
  const proc = Bun.spawn(['bun', 'test/fixtures/mcp-stdio-server.ts'], {
    stdin: new TextEncoder().encode(
      `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })}\n`,
    ),
    stdout: 'pipe',
    stderr: 'ignore',
  });
  const out = await new Response(proc.stdout).text();

  await proc.exited;
  expect(JSON.parse(out.trim().split('\n')[0]!)).toMatchObject({
    id: 1,
    result: { tools: expect.any(Array) },
  });
});

test('the reason a call was refused is still a code an McpTestError carries', async () => {
  const app = await boot();
  const error = await (
    await McpTestClient.create(app)
  )
    .getPrompt('about', {})
    .catch((e: McpTestError) => e);

  expect(error).toMatchObject({ code: -32602 });
  await app.close();
});
