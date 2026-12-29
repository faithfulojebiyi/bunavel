import { afterAll, beforeAll, expect, test } from 'bun:test';
import { Bunavel, type Application } from 'bunavel';
import { McpTestClient } from 'bunavel/mcp/testing';
import { AppModule } from '../src/app.module';

let app: Application;
let mcp: McpTestClient;

beforeAll(async () => {
  app = await Bunavel.create(AppModule);
  await app.init();
  mcp = await McpTestClient.create(app, { capabilities: { elicitation: {} } });
});
afterAll(() => app.close());

test('add, search and read', async () => {
  const added = await mcp.callTool('add', { text: 'Buy oat milk', tags: ['shopping'] });

  expect(added.structuredContent).toEqual({ id: '1', text: 'Buy oat milk', tags: ['shopping'] });
  expect((await mcp.callTool('search', { query: 'shopping' })).structuredContent).toHaveLength(1);
  expect((await mcp.readResource('notes://1')).contents).toEqual([
    { uri: 'notes://1', mimeType: 'text/plain', text: 'Buy oat milk' },
  ]);
  expect(
    await mcp.complete({ resourceTemplate: 'notes://{id}' }, { name: 'id', value: '' }),
  ).toMatchObject({
    values: ['1'],
  });
});

test('remove asks the user first', async () => {
  await mcp.callTool('add', { text: 'Old idea' });

  const result = await mcp.callToolWithInput('remove', { id: '2' }, () => ({
    confirm: { action: 'accept', content: { sure: true } },
  }));

  expect(result.content).toEqual([{ type: 'text', text: 'Deleted note 2.' }]);
});

test('a 2025-era client can use it too', async () => {
  const legacy = await McpTestClient.create(app, { era: 'legacy' });
  const prompt = await legacy.getPrompt('summarize', { topic: 'shopping' });

  expect(prompt.messages[0]).toMatchObject({ role: 'user', content: { type: 'text' } });
});

test('a client that only opens URLs is not asked with a form: remove deletes directly', async () => {
  const urlOnly = await McpTestClient.create(app, { capabilities: { elicitation: { url: {} } } });
  const added = await urlOnly.callTool('add', { text: 'Old note' });
  const { id } = added.structuredContent as { id: string };

  expect((await urlOnly.callTool('remove', { id })).content).toEqual([
    { type: 'text', text: `Deleted note ${id}.` },
  ]);
});
