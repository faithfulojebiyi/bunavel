// The same raw requests sent to the official SDK's server (@modelcontextprotocol/server,
// createMcpHandler) and to bunavel's, serving the same primitives: the answers must agree.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { Bunavel, Module, type Application } from 'bunavel';
import { McpModule } from 'bunavel/mcp';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { readMessages } from '../packages/mcp/src/testing/read-messages';
import { Notes, sdkNotes } from './fixtures/mcp-notes';

@Module({
  imports: [McpModule.forRoot({ name: 'notes', version: '1.0.0', instructions: 'Use the notes.' })],
  providers: [Notes],
})
class AppModule {}

let app: Application;
const sdk = createMcpHandler(() => sdkNotes(), { onerror: () => {} });

beforeAll(async () => {
  app = await Bunavel.create(AppModule);
  await app.init();
});
afterAll(async () => {
  await app.close();
  await sdk.close();
});

const V = '2026-07-28';
const caps = {
  'io.modelcontextprotocol/protocolVersion': V,
  'io.modelcontextprotocol/clientCapabilities': {},
};

interface Raw {
  method?: string;
  headers?: Record<string, string>;
  body?: unknown;
}

const JSON_HEADERS = {
  'content-type': 'application/json',
  accept: 'application/json, text/event-stream',
};

function modern(
  method: string,
  params: Record<string, unknown> = {},
  extra: Record<string, string> = {},
): Raw {
  const name = method === 'resources/read' ? params.uri : params.name;

  return {
    headers: {
      ...JSON_HEADERS,
      'mcp-protocol-version': V,
      'mcp-method': method,
      ...(typeof name === 'string' &&
        ['tools/call', 'prompts/get', 'resources/read'].includes(method) && { 'mcp-name': name }),
      ...extra,
    },
    body: {
      jsonrpc: '2.0',
      id: 1,
      method,
      params: { ...params, _meta: { ...caps, ...(params._meta as object) } },
    },
  };
}

function legacy(method: string, params: Record<string, unknown> = {}, version = '2025-11-25'): Raw {
  return {
    headers: {
      ...JSON_HEADERS,
      ...(method !== 'initialize' && { 'mcp-protocol-version': version }),
    },
    body: { jsonrpc: '2.0', id: 1, method, params },
  };
}

async function answer(res: Response) {
  const messages =
    res.status === 202 || res.status === 405
      ? []
      : await readMessages(res).catch(() => ['<unparsable>']);

  return { status: res.status, messages };
}

async function both(raw: Raw) {
  const init = (): RequestInit => ({
    method: raw.method ?? 'POST',
    headers: raw.headers ?? JSON_HEADERS,
    ...(raw.body !== undefined && {
      body: typeof raw.body === 'string' ? raw.body : JSON.stringify(raw.body),
    }),
  });
  const ours = await answer(await app.handle('/mcp', init()));
  const theirs = await answer(await sdk.fetch(new Request('http://localhost/mcp', init())));

  return { ours, theirs };
}

async function agree(raw: Raw) {
  const { ours, theirs } = await both(raw);

  expect(ours).toEqual(theirs);

  return ours;
}

/** Only the status and the error code (messages that differ in wording only). */
async function agreeOnCode(raw: Raw) {
  const { ours, theirs } = await both(raw);
  const code = (a: { messages: unknown[] }) =>
    (a.messages[0] as { error?: { code: number } } | undefined)?.error?.code;

  expect({ status: ours.status, code: code(ours) }).toEqual({
    status: theirs.status,
    code: code(theirs),
  });

  return ours;
}

describe('2026-07-28', () => {
  test('server/discover', async () => {
    const { ours, theirs } = await both(modern('server/discover'));
    const result = ours.messages[0] as {
      result: { capabilities: { resources: Record<string, unknown> } };
    };

    // bunavel serves resource subscriptions (subscriptions/listen); the SDK's server doesn't by default.
    expect(result.result.capabilities.resources.subscribe).toBe(true);
    delete result.result.capabilities.resources.subscribe;
    expect(ours).toEqual(theirs);
  });
  test('tools/list', () => agree(modern('tools/list')));
  test('tools/call', () => agree(modern('tools/call', { name: 'add', arguments: { a: 1, b: 2 } })));
  test('a non-object structured result', () =>
    agree(modern('tools/call', { name: 'list', arguments: {} })));
  test('invalid arguments', () =>
    agree(modern('tools/call', { name: 'add', arguments: { a: 'x', b: 1 } })));
  test('an unknown tool', () => agree(modern('tools/call', { name: 'nope', arguments: {} })));
  test('resources/list', () => agree(modern('resources/list')));
  test('resources/templates/list', () => agree(modern('resources/templates/list')));
  test('resources/read', () => agree(modern('resources/read', { uri: 'config://app' })));
  test('a template read', () => agree(modern('resources/read', { uri: 'notes://1' })));
  test('an unknown resource', () => agree(modern('resources/read', { uri: 'nothing://here' })));
  test('an invalid resource URI', () => agree(modern('resources/read', { uri: 'not a uri' })));
  test('prompts/list', () => agree(modern('prompts/list')));
  test('prompts/get', () =>
    agree(modern('prompts/get', { name: 'review', arguments: { code: 'x' } })));
  test('an unknown prompt', () => agree(modern('prompts/get', { name: 'nope', arguments: {} })));
  test('invalid prompt arguments', () =>
    agreeOnCode(modern('prompts/get', { name: 'review', arguments: {} })));
  test('completion/complete', () =>
    agree(
      modern('completion/complete', {
        ref: { type: 'ref/resource', uri: 'notes://{id}' },
        argument: { name: 'id', value: '1' },
      }),
    ));
  test('an unknown method', () => agree(modern('nope/nope')));
  test('ping is not a 2026-07-28 method', () => agree(modern('ping')));
  test('a notification', () =>
    agree({
      ...modern('notifications/initialized'),
      body: { jsonrpc: '2.0', method: 'notifications/initialized', params: { _meta: caps } },
    }));
});

describe('the request ladder', () => {
  test('GET', () => agree({ method: 'GET', headers: { accept: 'text/event-stream' } }));
  test('DELETE', () => agree({ method: 'DELETE' }));
  test('a non-JSON content type', () =>
    agree({
      ...modern('tools/list'),
      headers: { ...modern('tools/list').headers, 'content-type': 'text/plain' },
    }));
  test('a parse error', () => agree({ headers: modern('tools/list').headers, body: '{oops' }));
  test('not JSON-RPC', () => agree({ headers: modern('tools/list').headers, body: { hello: 1 } }));
  test('an envelope without clientCapabilities', () =>
    agree({
      ...modern('tools/list'),
      body: {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/list',
        params: { _meta: { 'io.modelcontextprotocol/protocolVersion': V } },
      },
    }));
  test('an invalid log level', () =>
    agreeOnCode({
      ...modern('tools/list'),
      body: {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/list',
        params: { _meta: { ...caps, 'io.modelcontextprotocol/logLevel': 'loud' } },
      },
    }));
  test('header and body versions disagree', () =>
    agree(modern('tools/list', {}, { 'mcp-protocol-version': '2099-01-01' })));
  test('Mcp-Method disagrees', () =>
    agree(modern('tools/list', {}, { 'mcp-method': 'prompts/list' })));
  test('Mcp-Method missing', () => {
    const raw = modern('tools/list');

    delete raw.headers!['mcp-method'];

    return agree(raw);
  });
  test('MCP-Protocol-Version missing', () => {
    const raw = modern('tools/list');

    delete raw.headers!['mcp-protocol-version'];

    return agree(raw);
  });
  test('Mcp-Name missing', () => {
    const raw = modern('tools/call', { name: 'add', arguments: { a: 1, b: 2 } });

    delete raw.headers!['mcp-name'];

    return agree(raw);
  });
  test('Mcp-Name disagrees', () =>
    agree(
      modern('tools/call', { name: 'add', arguments: { a: 1, b: 2 } }, { 'mcp-name': 'echo' }),
    ));
  test('Mcp-Name in Base64', () =>
    agree(
      modern(
        'tools/call',
        { name: 'add', arguments: { a: 1, b: 2 } },
        { 'mcp-name': `=?base64?${btoa('add')}?=` },
      ),
    ));
  test('an unsupported revision', () =>
    agree({
      ...modern('tools/list', {}, { 'mcp-protocol-version': '2099-01-01' }),
      body: {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/list',
        params: { _meta: { ...caps, 'io.modelcontextprotocol/protocolVersion': '2099-01-01' } },
      },
    }));
  test('a batch with a 2026-07-28 request', () =>
    agree({ headers: JSON_HEADERS, body: [modern('tools/list').body] }));
  test('an empty batch', () => agree({ headers: JSON_HEADERS, body: [] }));
  test('initialize with a 2026-07-28 header', () =>
    agree({
      ...legacy('initialize', {
        protocolVersion: '2025-11-25',
        capabilities: {},
        clientInfo: { name: 'x', version: '1' },
      }),
      headers: { ...JSON_HEADERS, 'mcp-protocol-version': V },
    }));
  test('a 2026-07-28 header without an envelope', () =>
    agree({
      headers: { ...JSON_HEADERS, 'mcp-protocol-version': V, 'mcp-method': 'tools/list' },
      body: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
    }));
});

describe('2025-era', () => {
  const init = {
    protocolVersion: '2025-11-25',
    capabilities: {},
    clientInfo: { name: 'x', version: '1' },
  };

  test('initialize', () => agree(legacy('initialize', init)));
  test('initialize asking for an old revision', () =>
    agree(legacy('initialize', { ...init, protocolVersion: '2024-11-05' })));
  test('initialize asking for an unknown revision', () =>
    agree(legacy('initialize', { ...init, protocolVersion: '1999-01-01' })));
  test('ping', () => agree(legacy('ping')));
  test('tools/list wraps a non-object output schema', () => agree(legacy('tools/list')));
  test('tools/call', () => agree(legacy('tools/call', { name: 'add', arguments: { a: 1, b: 2 } })));
  test('a non-object structured result is wrapped', () =>
    agree(legacy('tools/call', { name: 'list', arguments: {} })));
  test('resources/read', () => agree(legacy('resources/read', { uri: 'notes://1' })));
  test('an unknown resource', () => agree(legacy('resources/read', { uri: 'nothing://here' })));
  test('prompts/get', () =>
    agree(legacy('prompts/get', { name: 'review', arguments: { code: 'x' } })));
  test('without MCP-Protocol-Version', () =>
    agree({ ...legacy('tools/list'), headers: JSON_HEADERS }));
  test('an unsupported MCP-Protocol-Version', () =>
    agreeOnCode(legacy('tools/list', {}, '1999-01-01')));
  test('an Accept without text/event-stream', () =>
    agree({
      ...legacy('tools/list'),
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        'mcp-protocol-version': '2025-11-25',
      },
    }));
  test('a notification', () =>
    agree({
      headers: JSON_HEADERS,
      body: { jsonrpc: '2.0', method: 'notifications/initialized' },
    }));
  test('server/discover is not a 2025 method', () => agree(legacy('server/discover')));
});
