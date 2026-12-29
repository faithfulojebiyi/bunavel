// One McpStdio, listened on twice: nothing from the first session reaches the second — not a
// late answer, and not a late cleanup of a request id the second session reuses.
import { expect, test } from 'bun:test';
import { Bunavel, Injectable, Module } from 'bunavel';
import { type McpExecutionContext, McpModule, McpStdio, Resource, Tool } from 'bunavel/mcp';

let gate: Promise<void> | undefined;
let releaseTool!: () => void;
const aborted: string[] = [];

@Injectable()
class Work {
  @Tool()
  async stuck(_: unknown, ctx: McpExecutionContext) {
    ctx.signal.addEventListener('abort', () => aborted.push('stuck'));
    await new Promise<void>((resolve) => (releaseTool = resolve));

    return 'late from its session';
  }

  @Resource({ uri: 'notes://open' })
  open() {
    return 'open';
  }
}

@Module({
  imports: [
    McpModule.forRoot({
      name: 'x',
      version: '1',
      filter: async () => {
        await gate;

        return {};
      },
    }),
  ],
  providers: [Work],
})
class AppModule {}

const meta = {
  'io.modelcontextprotocol/protocolVersion': '2026-07-28',
  'io.modelcontextprotocol/clientCapabilities': {},
};
const line = (m: Record<string, unknown>) => `${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`;

const open = (stdio: McpStdio) => {
  const lines: Array<Record<string, unknown>> = [];
  let push!: (text: string) => void;
  const input = new ReadableStream<Uint8Array>({
    start(controller) {
      push = (text) => controller.enqueue(new TextEncoder().encode(text));
    },
  });
  const done = stdio.listen({ input, write: (text: string) => lines.push(JSON.parse(text)) });

  return { lines, done, send: (m: Record<string, unknown>) => push(line(m)) };
};

const call = (id: number, name: string) => ({
  id,
  method: 'tools/call',
  params: { name, arguments: {}, _meta: meta },
});

test('a second listen() never receives an answer from the first', async () => {
  gate = undefined;

  const ctx = await Bunavel.createApplicationContext(AppModule, { logger: false });

  ctx.shutdownTimeout = 0;

  const stdio = ctx.get(McpStdio);
  const first = open(stdio);

  first.send(call(7, 'stuck'));
  await Bun.sleep(20);
  stdio.close();
  await first.done;

  const second = open(stdio);

  await Bun.sleep(10);
  // Its own id 7 is free, and the first session's late answer never shows up here.
  second.send({ id: 7, method: 'tools/list', params: { _meta: meta } });
  await Bun.sleep(20);
  releaseTool();
  await Bun.sleep(20);
  expect(second.lines).toEqual([{ jsonrpc: '2.0', id: 7, result: expect.anything() }]);
  expect(JSON.stringify(second.lines)).not.toContain('late from its session');
  await ctx.close();
});

test("a first session's late request leaves the second's same id alone", async () => {
  let release!: () => void;

  gate = new Promise((resolve) => (release = resolve));
  aborted.length = 0;

  const ctx = await Bunavel.createApplicationContext(AppModule, { logger: false });

  ctx.shutdownTimeout = 0;

  const stdio = ctx.get(McpStdio);
  const first = open(stdio);

  first.send({
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'c', version: '1' },
    },
  });
  first.send({ id: 2, method: 'resources/subscribe', params: { uri: 'notes://open' } });
  await Bun.sleep(20);
  stdio.close();
  await first.done;

  const second = open(stdio);

  gate = undefined;
  second.send(call(2, 'stuck'));
  await Bun.sleep(20);
  // The first session's subscribe resumes now, and must not drop the second's id 2.
  release();
  await Bun.sleep(20);
  second.send({ method: 'notifications/cancelled', params: { requestId: 2 } });
  await Bun.sleep(20);
  expect(aborted).toEqual(['stuck']);
  releaseTool();
  await ctx.close();
});
