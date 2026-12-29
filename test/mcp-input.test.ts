// Multi round-trip requests (2026-07-28): ctx.inputRequired(), signed request state, and the
// official client fulfilling them.
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { Bunavel, Injectable, Module, type Application } from 'bunavel';
import {
  type ElicitResult,
  type McpExecutionContext,
  McpInput,
  McpModule,
  Tool,
} from 'bunavel/mcp';
import { McpTestClient, type McpTestError } from 'bunavel/mcp/testing';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { z } from 'zod';

const confirm = z.object({ ok: z.boolean() });

@Injectable()
class Booking {
  @Tool({ inputSchema: z.object({ flight: z.string() }) })
  book({ flight }: { flight: string }, ctx: McpExecutionContext) {
    const answer = ctx.inputResponse<ElicitResult>('confirm');

    if (!answer)
      return ctx.inputRequired({
        inputRequests: { confirm: McpInput.elicit(`Book ${flight}?`, confirm) },
        state: { flight, step: 1 },
      });

    const state = ctx.requestState<{ flight: string; step: number }>();

    return answer.action === 'accept' && answer.content?.ok
      ? `booked ${state?.flight}`
      : 'cancelled';
  }

  @Tool()
  counter(_: unknown, ctx: McpExecutionContext) {
    const n = ctx.requestState<number>() ?? 0;

    return n < 2 ? ctx.inputRequired({ state: n + 1 }) : `done after ${n}`;
  }
}

@Module({
  imports: [
    McpModule.forRoot({ name: 'booking', version: '1.0.0', requestStateSecret: 'x'.repeat(32) }),
  ],
  providers: [Booking],
})
class AppModule {}

let app: Application;

beforeAll(async () => {
  app = await Bunavel.create(AppModule);
  await app.init();
});
afterAll(() => app.close());

test('an elicitation round trip', async () => {
  const mcp = await McpTestClient.create(app, { capabilities: { elicitation: { form: {} } } });
  const first = await mcp.callTool('book', { flight: 'BA1' });

  expect(first).toMatchObject({
    resultType: 'input_required',
    inputRequests: {
      confirm: {
        method: 'elicitation/create',
        params: { mode: 'form', message: 'Book BA1?', requestedSchema: { type: 'object' } },
      },
    },
  });
  expect(typeof first.requestState).toBe('string');

  const done = await mcp.callToolWithInput('book', { flight: 'BA1' }, () => ({
    confirm: { action: 'accept', content: { ok: true } },
  }));

  expect(done.content).toEqual([{ type: 'text', text: 'booked BA1' }]);
});

test('state alone, over several rounds', async () => {
  const mcp = await McpTestClient.create(app);

  expect((await mcp.callToolWithInput('counter', {}, () => ({}))).content).toEqual([
    { type: 'text', text: 'done after 2' },
  ]);
});

test('tampered or misdirected state is refused', async () => {
  const mcp = await McpTestClient.create(app, { capabilities: { elicitation: {} } });
  const first = await mcp.callTool('counter');
  const state = String(first.requestState);
  const tampered = await mcp.request('tools/call', {
    name: 'counter',
    arguments: {},
    requestState: `${state.slice(0, -2)}xx`,
  });

  expect(tampered).toMatchObject({
    isError: true,
    content: [{ text: 'Invalid requestState: bad signature' }],
  });

  const elsewhere = await mcp.request('tools/call', {
    name: 'book',
    arguments: { flight: 'X' },
    requestState: state,
    inputResponses: { confirm: { action: 'accept', content: { ok: true } } },
  });

  expect(elsewhere).toMatchObject({
    isError: true,
    content: [{ text: 'Invalid requestState: issued for another request' }],
  });
});

test('a client without the capability gets -32021 (HTTP 400)', async () => {
  const mcp = await McpTestClient.create(app);
  const error = (await mcp
    .callTool('book', { flight: 'BA1' })
    .catch((e: unknown) => e)) as McpTestError;

  expect(error).toMatchObject({
    code: -32021,
    status: 400,
    data: { requiredCapabilities: { elicitation: { form: {} } } },
  });
});

test('a 2025-era client gets a tool error', async () => {
  const mcp = await McpTestClient.create(app, { era: 'legacy', capabilities: { elicitation: {} } });
  const result = await mcp.callTool('book', { flight: 'BA1' });

  expect(result.isError).toBe(true);
  expect(String((result.content as Array<{ text: string }>)[0]!.text)).toContain(
    'needs protocol revision 2026-07-28',
  );
});

test('the official client fulfils the elicitation', async () => {
  const client = new Client(
    { name: 'sdk', version: '1.0.0' },
    {
      capabilities: { elicitation: { form: {} } },
      versionNegotiation: { mode: { pin: '2026-07-28' } },
    },
  );
  const asked: string[] = [];

  client.setRequestHandler('elicitation/create', (request) => {
    asked.push(String((request.params as { message: string }).message));

    return { action: 'accept', content: { ok: true } };
  });
  await client.connect(
    new StreamableHTTPClientTransport(new URL('http://localhost/mcp'), {
      fetch: (url, init) => app.handle(new Request(String(url), init as RequestInit)),
    }),
  );

  expect((await client.callTool({ name: 'book', arguments: { flight: 'LH9' } })).content).toEqual([
    { type: 'text', text: 'booked LH9' },
  ]);
  expect(asked).toEqual(['Book LH9?']);
  await client.close();
});
