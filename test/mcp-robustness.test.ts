// Answers that can't be serialized, late notifications, shutdown, header parsing, request
// scope for runtime primitives, runtime resource URIs, and stdio subscriptions under filter.
import { expect, spyOn, test } from 'bun:test';
import { Bunavel, Injectable, Module, Scope, type CanActivate } from 'bunavel';
import {
  type McpExecutionContext,
  McpModule,
  McpRegistry,
  McpStdio,
  Resource,
  Tool,
} from 'bunavel/mcp';
import { McpTestClient, type McpTestError } from 'bunavel/mcp/testing';
import { readMcpHeaders } from '../packages/mcp/src/protocol/classify';
import { McpHttpHandler } from '../packages/mcp/src/transport/http-handler';

let late: McpExecutionContext | undefined;

@Injectable()
class Primitives {
  @Tool()
  big() {
    return { content: [], structuredContent: { n: 1n } };
  }

  @Tool()
  background(_: unknown, ctx: McpExecutionContext) {
    late = ctx;

    return 'started';
  }

  @Resource({ uri: 'secret://report' }) report() {
    return 'report';
  }
}

@Module({
  imports: [
    McpModule.forRoot({
      name: 'x',
      version: '1',
      filter: (all, serving) =>
        serving.transport === 'stdio'
          ? { resources: all.resources.filter((r) => !r.uri.startsWith('secret:')) }
          : {},
    }),
  ],
  providers: [Primitives],
})
class AppModule {}

const quietly = async <T>(run: () => Promise<T>) => {
  const quiet = spyOn(console, 'error').mockImplementation(() => {});

  try {
    return await run();
  } finally {
    quiet.mockRestore();
  }
};

test('a result that cannot be serialized is answered with an internal error', async () => {
  const app = await Bunavel.create(AppModule);

  await app.init();

  const error = await quietly(() =>
    McpTestClient.create(app).then((mcp) => mcp.callTool('big').catch((e: McpTestError) => e)),
  );

  expect(error).toMatchObject({ code: -32603, message: 'Internal server error' });
  await app.close();
});

test('progress reported after the answer is dropped', async () => {
  const app = await Bunavel.create(AppModule);

  await app.init();

  const mcp = await McpTestClient.create(app);

  expect((await mcp.callTool('background', {}, { progressToken: 't' })).content).toEqual([
    { type: 'text', text: 'started' },
  ]);
  expect(() => late!.reportProgress(1)).not.toThrow();
  await app.close();
});

test('a subscription opened while shutting down ends at once', async () => {
  const app = await Bunavel.create(AppModule);

  await app.init();
  app.get(McpHttpHandler).closeAll();

  const mcp = await McpTestClient.create(app);
  const res = await mcp.send('subscriptions/listen', { notifications: { toolsListChanged: true } });

  expect(res.result).toMatchObject({ resultType: 'complete' });
  await app.close();
});

test('header values are trimmed in linear time', () => {
  const headers = new Headers({ 'mcp-method': `a${' '.repeat(60_000)}b`, 'mcp-name': '  x\t' });
  const started = performance.now();
  const read = readMcpHeaders(headers);

  expect(performance.now() - started).toBeLessThan(50);
  expect(read.name).toBe('x');
});

test('a request-scoped global guard works on primitives registered at runtime', async () => {
  @Injectable({ scope: Scope.REQUEST })
  class ScopedGuard implements CanActivate {
    canActivate() {
      return true;
    }
  }

  @Module({ imports: [McpModule.forRoot({ name: 'x', version: '1' })], providers: [ScopedGuard] })
  class Runtime {}

  const app = await Bunavel.create(Runtime);

  app.useGlobalGuards(ScopedGuard);
  await app.init();
  app.get(McpRegistry).registerTool({ name: 'late' }, () => 'ok');
  expect((await (await McpTestClient.create(app)).callTool('late')).content).toEqual([
    { type: 'text', text: 'ok' },
  ]);
  await app.close();
});

test('registerResource() refuses a relative URI', async () => {
  const app = await Bunavel.create(AppModule);

  await app.init();
  expect(() =>
    app.get(McpRegistry).registerResource({ name: 'rel', uri: 'not-absolute' }, () => 'x'),
  ).toThrow('the resource needs an absolute { uri }');
  await app.close();
});

test('a 2025-era stdio client cannot subscribe to a resource filter hides', async () => {
  const app = await Bunavel.createApplicationContext(AppModule, { logger: false });
  const lines: Array<Record<string, unknown>> = [];
  const text = [
    {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'c', version: '1' },
      },
    },
    { jsonrpc: '2.0', id: 2, method: 'resources/subscribe', params: { uri: 'secret://report' } },
  ]
    .map((m) => `${JSON.stringify(m)}\n`)
    .join('');

  await app.get(McpStdio).listen({
    input: new Response(text).body!,
    write: (line: string) => lines.push(JSON.parse(line)),
  });
  expect(lines.find((m) => m.id === 2)).toMatchObject({
    error: { code: -32602, message: 'Resource not found: secret://report' },
  });
  await app.close();
});

test('completion context values must be strings', async () => {
  @Injectable()
  class Repos {
    @Resource({ uri: 'x://fixed' }) fixed() {
      return 'x';
    }
  }
  const { ResourceTemplate } = await import('bunavel/mcp');

  @Injectable()
  class Templates {
    @ResourceTemplate({ uriTemplate: 'repos://{owner}/{repo}', complete: { repo: () => ['app'] } })
    repo() {
      return 'r';
    }
  }
  @Module({
    imports: [McpModule.forRoot({ name: 'x', version: '1' })],
    providers: [Repos, Templates],
  })
  class Completing {}

  const app = await Bunavel.create(Completing);

  await app.init();

  const mcp = await McpTestClient.create(app);
  const error = await mcp
    .request('completion/complete', {
      ref: { type: 'ref/resource', uri: 'repos://{owner}/{repo}' },
      argument: { name: 'repo', value: '' },
      context: { arguments: { owner: { $ne: null } } },
    })
    .catch((e: McpTestError) => e);

  expect(error).toMatchObject({ code: -32602 });
  await app.close();
});

test('a subscription matches resource updates by normalized URI', async () => {
  @Injectable()
  class Site {
    @Resource({ uri: 'https://example.com' }) home() {
      return 'home';
    }
  }
  @Module({ imports: [McpModule.forRoot({ name: 'x', version: '1' })], providers: [Site] })
  class SiteModule {}

  const app = await Bunavel.create(SiteModule);

  await app.init();

  const { McpNotifier } = await import('bunavel/mcp');
  const sub = await (
    await McpTestClient.create(app)
  ).listen({ resourceSubscriptions: ['https://Example.com/'] });

  expect(await sub.next()).toMatchObject({
    params: { notifications: { resourceSubscriptions: ['https://Example.com/'] } },
  });
  app.get(McpNotifier).resourceUpdated('https://example.com');
  expect(await sub.next()).toMatchObject({
    method: 'notifications/resources/updated',
    params: { uri: 'https://Example.com/' },
  });
  sub.close();
  await app.close();
});
