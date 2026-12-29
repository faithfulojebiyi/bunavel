// The official MCP client (@modelcontextprotocol/client) against bunavel's server: over
// Streamable HTTP in both eras, and over stdio.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { Bunavel, Module, type Application } from 'bunavel';
import { McpModule } from 'bunavel/mcp';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { Notes } from './fixtures/mcp-notes';

@Module({
  imports: [McpModule.forRoot({ name: 'notes', version: '1.0.0', instructions: 'Use the notes.' })],
  providers: [Notes],
})
class AppModule {}

let app: Application;

beforeAll(async () => {
  app = await Bunavel.create(AppModule);
  await app.init();
});
afterAll(() => app.close());

type Mode = 'legacy' | 'auto' | { pin: string };

async function connect(mode: Mode): Promise<Client> {
  const client = new Client(
    { name: 'sdk-test', version: '1.0.0' },
    { versionNegotiation: { mode } },
  );
  const transport = new StreamableHTTPClientTransport(new URL('http://localhost/mcp'), {
    fetch: (url, init) => app.handle(new Request(String(url), init as RequestInit)),
  });

  await client.connect(transport);

  return client;
}

async function exercise(client: Client) {
  const tools = await client.listTools();

  expect(tools.tools.map((t) => t.name)).toEqual(['add', 'echo', 'list']);
  expect(await client.callTool({ name: 'add', arguments: { a: 2, b: 3 } })).toMatchObject({
    structuredContent: { sum: 5 },
  });

  const list = await client.callTool({ name: 'list', arguments: {} });

  expect(list.isError).toBeFalsy();

  const progress: number[] = [];
  const echo = await client.callTool(
    { name: 'echo', arguments: { text: 'hi' } },
    { onprogress: (p: { progress: number }) => progress.push(p.progress) },
  );

  expect(echo.content).toEqual([{ type: 'text', text: 'hi' }]);
  expect(progress).toEqual([1]);

  expect((await client.readResource({ uri: 'notes://1' })).contents).toEqual([
    { uri: 'notes://1', mimeType: 'text/plain', text: 'first note' },
  ]);
  expect(
    (await client.listResourceTemplates()).resourceTemplates.map((t) => t.uriTemplate),
  ).toEqual(['notes://{id}']);
  expect(
    (await client.getPrompt({ name: 'review', arguments: { code: 'x' } })).messages[0]!.content,
  ).toEqual({
    type: 'text',
    text: 'Review:\nx',
  });
  expect(
    (
      await client.complete({
        ref: { type: 'ref/resource', uri: 'notes://{id}' },
        argument: { name: 'id', value: '1' },
      })
    ).completion.values,
  ).toEqual(['1', '10']);
  await expect(client.callTool({ name: 'nope', arguments: {} })).rejects.toThrow(
    'Tool nope not found',
  );
}

describe('Streamable HTTP', () => {
  test('a 2025-era client (initialize)', async () => {
    const client = await connect('legacy');

    expect(client.getServerVersion()).toMatchObject({ name: 'notes', version: '1.0.0' });
    expect(client.getInstructions()).toBe('Use the notes.');
    await exercise(client);
    await client.close();
  });

  test('a 2026-07-28 client (discover)', async () => {
    const client = await connect({ pin: '2026-07-28' });

    await exercise(client);
    await client.close();
  });

  test('a negotiating client picks 2026-07-28', async () => {
    const client = await connect('auto');

    expect(client.getNegotiatedProtocolVersion?.()).toBe('2026-07-28');
    await exercise(client);
    await client.close();
  });
});

describe('stdio', () => {
  for (const mode of ['legacy', { pin: '2026-07-28' }] as Mode[]) {
    test(`a ${typeof mode === 'string' ? '2025-era' : '2026-07-28'} client`, async () => {
      const client = new Client(
        { name: 'sdk-test', version: '1.0.0' },
        { versionNegotiation: { mode } },
      );

      await client.connect(
        new StdioClientTransport({
          command: process.execPath,
          args: [join(import.meta.dir, 'fixtures/mcp-stdio-server.ts')],
        }),
      );
      await exercise(client);
      await client.close();
    }, 20_000);
  }
});
