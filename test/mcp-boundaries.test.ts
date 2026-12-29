// A fixed resource under another spelling, data shaped like an input request, and the stdio
// request scope outliving work an interceptor's timeout left running.
import { expect, test } from 'bun:test';
import { Bunavel, inject, Injectable, Module, Scope, UseInterceptors } from 'bunavel';
import { McpModule, McpStdio, Resource, ResourceTemplate, Tool } from 'bunavel/mcp';
import { McpTestClient, type McpTestError } from 'bunavel/mcp/testing';

const events: string[] = [];

@Injectable({ scope: Scope.REQUEST })
class Connection {
  onRequestDestroy() {
    events.push('destroyed');
  }
}

class Deadline {
  intercept(_ctx: unknown, next: (options?: { signal?: AbortSignal }) => unknown) {
    return next({ signal: AbortSignal.timeout(20) });
  }
}

@Injectable({ scope: Scope.REQUEST })
class Primitives {
  readonly conn = inject(Connection);

  @Resource({ uri: 'notes://secret', scopes: ['notes:admin'] })
  secret() {
    return 'fixed:secret';
  }

  @ResourceTemplate({ uriTemplate: 'notes://{id}' })
  note({ id }: { id: string }) {
    return `template:${id}`;
  }

  @Tool()
  lookalike() {
    return {
      resultType: 'input_required',
      inputRequests: { go: { method: 'elicitation/create', params: { mode: 'url', url: 'x' } } },
    };
  }

  @UseInterceptors(Deadline)
  @Tool()
  async slow() {
    await Bun.sleep(80);
    events.push('finished');

    return 'late';
  }
}

@Module({
  imports: [McpModule.forRoot({ name: 'x', version: '1' })],
  providers: [Primitives, Connection],
})
class AppModule {}

test('another spelling of a fixed resource is that resource, not a template match', async () => {
  const app = await Bunavel.create(AppModule);

  await app.init();

  const mcp = await McpTestClient.create(app);

  // Without auth the scope isn't enforced, but the fixed resource answers, not the template.
  expect((await mcp.readResource('notes://secre%74')).contents).toEqual([
    expect.objectContaining({ text: 'fixed:secret' }),
  ]);
  expect((await mcp.readResource('notes://other')).contents).toEqual([
    expect.objectContaining({ text: 'template:other' }),
  ]);
  await app.close();
});

test('data shaped like an input request is the tool’s data', async () => {
  const app = await Bunavel.create(AppModule);

  await app.init();

  const result = await (
    await McpTestClient.create(app)
  )
    .callTool('lookalike')
    .catch((e: McpTestError) => e);

  expect(result).not.toHaveProperty('resultType', 'input_required');
  expect(JSON.stringify(result)).toContain('input_required');
  await app.close();
});

test('over stdio the request scope waits for work a timeout left running', async () => {
  events.length = 0;

  const ctx = await Bunavel.createApplicationContext(AppModule, { logger: false });
  const lines: Array<Record<string, unknown>> = [];
  let push!: (text: string) => void;
  const input = new ReadableStream<Uint8Array>({
    start(controller) {
      push = (text) => controller.enqueue(new TextEncoder().encode(text));
    },
  });

  void ctx.get(McpStdio).listen({ input, write: (line: string) => lines.push(JSON.parse(line)) });

  const meta = {
    'io.modelcontextprotocol/protocolVersion': '2026-07-28',
    'io.modelcontextprotocol/clientCapabilities': {},
  };

  push(
    `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'slow', arguments: {}, _meta: meta } })}\n`,
  );

  for (let i = 0; i < 100 && lines.length === 0; i++) await Bun.sleep(5);

  await Bun.sleep(120);
  // The scope ended only after the method the timeout gave up on finished.
  expect(events).toEqual(['finished', 'destroyed']);

  await ctx.close();
});
