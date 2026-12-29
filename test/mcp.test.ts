// The MCP server: primitives over Streamable HTTP in both eras.
import { afterAll, beforeAll, describe, expect, spyOn, test } from 'bun:test';
import { Bunavel, Injectable, Module, NotFoundException, type Application } from 'bunavel';
import {
  McpExecutionContext,
  McpModule,
  Prompt,
  Resource,
  ResourceTemplate,
  Tool,
} from 'bunavel/mcp';
import { McpTestClient, McpTestError } from 'bunavel/mcp/testing';
import { z } from 'zod';

@Injectable()
class Notes {
  private notes = new Map([['1', 'first note']]);

  @Tool({
    description: 'Add two numbers',
    inputSchema: z.object({ a: z.number(), b: z.number() }),
    outputSchema: z.object({ sum: z.number() }),
  })
  add({ a, b }: { a: number; b: number }) {
    return { sum: a + b };
  }

  @Tool({ description: 'Echo', inputSchema: z.object({ text: z.string() }) })
  echo({ text }: { text: string }, ctx: McpExecutionContext) {
    ctx.reportProgress(1, 2, 'halfway');

    return `${text} (${ctx.era})`;
  }

  @Tool()
  boom() {
    throw new Error('secret internals');
  }

  @Resource({ uri: 'config://app', mimeType: 'application/json' })
  config() {
    return { theme: 'dark' };
  }

  @ResourceTemplate({
    uriTemplate: 'notes://{id}',
    mimeType: 'text/plain',
    complete: { id: (v) => ['1', '2', '10'].filter((x) => x.startsWith(v)) },
  })
  note({ id }: { id: string }) {
    const note = this.notes.get(id);

    if (!note) throw new NotFoundException();

    return note;
  }

  @Prompt({
    description: 'Review code',
    argsSchema: z.object({ code: z.string().describe('The code') }),
  })
  review({ code }: { code: string }) {
    return `Review:\n${code}`;
  }
}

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

describe.each(['modern', 'legacy'] as const)('%s era', (era) => {
  let mcp: McpTestClient;

  beforeAll(async () => {
    mcp = await McpTestClient.create(app, { era });
  });

  test('lists and calls tools', async () => {
    const tools = await mcp.listTools();

    expect(tools.map((t) => t.name)).toEqual(['add', 'echo', 'boom']);
    expect(tools[0]!.inputSchema).toMatchObject({
      type: 'object',
      properties: { a: { type: 'number' } },
    });

    const result = await mcp.callTool('add', { a: 1, b: 2 });

    expect(result.structuredContent).toEqual({ sum: 3 });
    expect(result.content).toEqual([{ type: 'text', text: '{"sum":3}' }]);
  });

  test('invalid arguments and errors are tool results', async () => {
    const bad = await mcp.callTool('add', { a: 'x' });

    expect(bad.isError).toBe(true);
    expect(String((bad.content as Array<{ text: string }>)[0]!.text)).toContain(
      'Input validation error: Invalid arguments for tool add',
    );

    const quiet = spyOn(console, 'error').mockImplementation(() => {});
    const boom = await mcp.callTool('boom');

    // Logged, never sent: the client sees no internals.
    expect(quiet).toHaveBeenCalled();
    quiet.mockRestore();

    expect(boom).toMatchObject({
      isError: true,
      content: [{ type: 'text', text: 'Internal server error' }],
    });

    const missing = await mcp.callTool('nope').catch((e: McpTestError) => e);

    expect(missing).toMatchObject({ code: -32602, message: 'Tool nope not found' });
  });

  test('progress streams over SSE', async () => {
    const res = await mcp.send(
      'tools/call',
      { name: 'echo', arguments: { text: 'hi' } },
      { progressToken: 't1' },
    );

    expect(res.result).toMatchObject({ content: [{ type: 'text', text: `hi (${era})` }] });
    expect(res.notifications[0]).toMatchObject({
      method: 'notifications/progress',
      params: { progressToken: 't1', progress: 1, total: 2 },
    });
  });

  test('resources and templates', async () => {
    expect((await mcp.listResources()).map((r) => r.uri)).toEqual(['config://app']);
    expect((await mcp.listResourceTemplates()).map((r) => r.uriTemplate)).toEqual(['notes://{id}']);
    expect((await mcp.readResource('config://app')).contents).toEqual([
      { uri: 'config://app', mimeType: 'application/json', text: '{"theme":"dark"}' },
    ]);
    expect((await mcp.readResource('notes://1')).contents).toEqual([
      { uri: 'notes://1', mimeType: 'text/plain', text: 'first note' },
    ]);

    const missing = await mcp.readResource('notes://9').catch((e: McpTestError) => e);

    expect(missing).toMatchObject({
      code: -32602,
      message: 'Resource not found: notes://9',
      data: { uri: 'notes://9' },
    });
  });

  test('prompts and completions', async () => {
    expect(await mcp.listPrompts()).toEqual([
      {
        name: 'review',
        description: 'Review code',
        arguments: [{ name: 'code', description: 'The code', required: true }],
      },
    ]);
    expect((await mcp.getPrompt('review', { code: 'x' })).messages).toEqual([
      { role: 'user', content: { type: 'text', text: 'Review:\nx' } },
    ]);
    expect(
      await mcp.complete({ resourceTemplate: 'notes://{id}' }, { name: 'id', value: '1' }),
    ).toEqual({
      values: ['1', '10'],
      total: 2,
      hasMore: false,
    });
  });
});

test('discover and modern framing', async () => {
  const mcp = await McpTestClient.create(app);
  const discover = await mcp.discover();

  expect(discover).toMatchObject({
    supportedVersions: ['2026-07-28'],
    capabilities: {
      tools: { listChanged: true },
      resources: { listChanged: true, subscribe: true },
      prompts: { listChanged: true },
      completions: {},
    },
    instructions: 'Use the notes.',
    resultType: 'complete',
    ttlMs: 0,
    cacheScope: 'private',
    _meta: { 'io.modelcontextprotocol/serverInfo': { name: 'notes', version: '1.0.0' } },
  });
});
