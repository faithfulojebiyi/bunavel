// The MCP server's options and integrations: subscriptions, runtime registration, guards,
// interceptors and filters, request scope, filter, x-mcp-header, limits.
import { afterAll, beforeAll, describe, expect, spyOn, test } from 'bun:test';
import {
  Bunavel,
  Catch,
  inject,
  Injectable,
  Module,
  Scope,
  SetMetadata,
  UseFilters,
  UseGuards,
  UseInterceptors,
  type Application,
} from 'bunavel';
import {
  type McpExecutionContext,
  McpModule,
  McpNotifier,
  McpRegistry,
  Resource,
  ResourceTemplate,
  Tool,
} from 'bunavel/mcp';
import { McpTestClient, type McpTestError } from 'bunavel/mcp/testing';
import { z } from 'zod';

class Teapot extends Error {}

const Roles = (...roles: string[]) => SetMetadata('roles', roles);

class RolesGuard {
  canActivate(ctx: McpExecutionContext) {
    const roles = ctx.route.metadata.get('roles') as string[] | undefined;

    return !roles || roles.includes(ctx.headers.get('x-role') ?? '');
  }
}

class Shout {
  async intercept(ctx: McpExecutionContext, next: () => Promise<unknown>) {
    return String(await next()).toUpperCase();
  }
}

@Catch(Teapot)
class TeapotFilter {
  catch() {
    return 'short and stout';
  }
}

@Injectable({ scope: Scope.REQUEST })
class PerRequest {
  static made = 0;
  readonly n = ++PerRequest.made;
}

@Injectable()
@UseGuards(RolesGuard)
class Tools {
  private readonly per = inject(PerRequest);

  @Tool()
  open() {
    return 'open';
  }

  @Tool()
  @Roles('admin')
  admin() {
    return 'admin only';
  }

  @Tool()
  @UseInterceptors(Shout)
  quiet() {
    return 'hello';
  }

  @Tool()
  @UseFilters(TeapotFilter)
  brew() {
    throw new Teapot();
  }

  @Tool()
  scoped() {
    return this.per.n;
  }

  @Tool({ inputSchema: z.object({ region: z.string().meta({ 'x-mcp-header': 'Region' }) }) })
  regional({ region }: { region: string }) {
    return region;
  }

  @Tool()
  hidden() {
    return 'filtered out';
  }

  @Resource({ uri: 'feed://latest' })
  feed() {
    return 'latest';
  }
}

@Module({
  imports: [
    McpModule.forRoot({
      name: 'features',
      version: '1.0.0',
      pageSize: 3,
      filter: (all, serving) => ({
        tools: all.tools.filter(
          (t) => t.name !== 'hidden' || serving.http?.req.headers.get('x-all') === '1',
        ),
      }),
      http: { maxBodySize: 2048, keepAliveMs: 0 },
    }),
  ],
  providers: [Tools, PerRequest],
})
class AppModule {}

let app: Application;
let mcp: McpTestClient;

beforeAll(async () => {
  app = await Bunavel.create(AppModule);
  await app.init();
  mcp = await McpTestClient.create(app);
});
afterAll(() => app.close());

describe('enhancers', () => {
  test('guards read route metadata', async () => {
    expect((await mcp.callTool('open')).content).toEqual([{ type: 'text', text: 'open' }]);
    expect(await mcp.callTool('admin')).toMatchObject({
      isError: true,
      content: [{ text: 'Forbidden' }],
    });
    expect((await mcp.callTool('admin', {}, { headers: { 'x-role': 'admin' } })).content).toEqual([
      { type: 'text', text: 'admin only' },
    ]);
  });

  test('interceptors and filters', async () => {
    expect((await mcp.callTool('quiet')).content).toEqual([{ type: 'text', text: 'HELLO' }]);
    expect((await mcp.callTool('brew')).content).toEqual([
      { type: 'text', text: 'short and stout' },
    ]);
  });

  test('request-scoped providers get one instance per request', async () => {
    const a = (await mcp.callTool('scoped')).content;
    const b = (await mcp.callTool('scoped')).content;

    expect(a).not.toEqual(b);
  });
});

describe('listing', () => {
  test('pages, and the filter hides tools', async () => {
    const first = await mcp.request<{ tools: Array<{ name: string }>; nextCursor?: string }>(
      'tools/list',
    );

    expect(first.tools).toHaveLength(3);
    expect(first.nextCursor).toBeString();
    expect((await mcp.listTools()).map((t) => t.name)).not.toContain('hidden');
    expect(await mcp.callTool('hidden').catch((e: McpTestError) => e.message)).toBe(
      'Tool hidden not found',
    );
    expect((await mcp.callTool('hidden', {}, { headers: { 'x-all': '1' } })).content).toEqual([
      { type: 'text', text: 'filtered out' },
    ]);
    expect(
      await mcp.request('tools/list', { cursor: 'garbage' }).catch((e: McpTestError) => e.code),
    ).toBe(-32602);
  });
});

describe('x-mcp-header', () => {
  test('advertised, and checked against the arguments', async () => {
    const tool = (await mcp.listTools()).find((t) => t.name === 'regional')!;

    expect(tool.inputSchema).toMatchObject({
      properties: { region: { 'x-mcp-header': 'Region' } },
    });
    // listTools() taught the client the header: it sends Mcp-Param-Region itself.
    expect((await mcp.callTool('regional', { region: 'eu' })).content).toEqual([
      { type: 'text', text: 'eu' },
    ]);

    const wrong = await mcp
      .callTool('regional', { region: 'eu' }, { headers: { 'mcp-param-region': 'us' } })
      .catch((e: McpTestError) => e);

    expect(wrong).toMatchObject({ code: -32020, status: 400 });
  });
});

describe('subscriptions', () => {
  test('list changes and resource updates reach listen streams', async () => {
    const sub = await mcp.listen({
      toolsListChanged: true,
      resourceSubscriptions: ['feed://latest'],
      promptsListChanged: true,
    });

    expect(await sub.next()).toEqual({
      jsonrpc: '2.0',
      method: 'notifications/subscriptions/acknowledged',
      // No prompts: not honored.
      params: {
        notifications: { toolsListChanged: true, resourceSubscriptions: ['feed://latest'] },
        _meta: { 'io.modelcontextprotocol/subscriptionId': expect.any(Number) },
      },
    });

    const off = app
      .get(McpRegistry)
      .registerTool({ name: 'late', description: 'Added at runtime' }, () => 'late!');

    expect(await sub.next()).toMatchObject({ method: 'notifications/tools/list_changed' });
    expect((await mcp.callTool('late')).content).toEqual([{ type: 'text', text: 'late!' }]);

    app.get(McpNotifier).resourceUpdated('feed://latest');
    app.get(McpNotifier).resourceUpdated('feed://other');
    expect(await sub.next()).toMatchObject({
      method: 'notifications/resources/updated',
      params: { uri: 'feed://latest' },
    });

    off();
    expect(await sub.next()).toMatchObject({ method: 'notifications/tools/list_changed' });
    expect(await mcp.callTool('late').catch((e: McpTestError) => e.message)).toBe(
      'Tool late not found',
    );
    sub.close();
  });

  test('an invalid filter', async () => {
    const error = await mcp
      .request('subscriptions/listen', { notifications: 'all' })
      .catch((e: McpTestError) => e);

    expect(error).toMatchObject({ code: -32602 });
  });
});

describe('limits', () => {
  test('a body over maxBodySize is 413', async () => {
    const res = await mcp.post({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/list',
      params: { pad: 'x'.repeat(4096) },
    });

    expect(res.status).toBe(413);
  });

  test('a cross-site Origin is 403', async () => {
    const res = await mcp.post(
      { jsonrpc: '2.0', id: 1, method: 'ping' },
      { origin: 'https://evil.example' },
    );

    expect(res.status).toBe(403);
    expect(
      (
        await mcp.post(
          { jsonrpc: '2.0', id: 1, method: 'ping' },
          { origin: 'http://localhost:3000', 'mcp-protocol-version': '2025-11-25' },
        )
      ).status,
    ).toBe(200);
  });
});

describe('boot errors', () => {
  test('two tools with one name', async () => {
    @Injectable()
    class A {
      @Tool({ name: 'same' }) a() {}
    }
    @Injectable()
    class B {
      @Tool({ name: 'same' }) b() {}
    }
    @Module({ imports: [McpModule.forRoot({ name: 'x', version: '1' })], providers: [A, B] })
    class Dup {}

    const error = spyOn(console, 'error').mockImplementation(() => {});
    const dup = await Bunavel.create(Dup);

    await expect(dup.init()).rejects.toThrow('MCP tool "same" is declared twice: A.a and B.b');
    error.mockRestore();
    await dup.close().catch(() => {});
  });

  test('decorator mistakes', () => {
    expect(() => Resource({ uri: 'not a uri' })).toThrow('@Resource() needs { uri }');
    expect(() => {
      class Bad {
        @Tool({ name: '-bad' }) x() {}
      }

      return Bad;
    }).not.toThrow();
  });
});

describe('completions', () => {
  test('a completer named by method runs on the instance, behind guards', async () => {
    @Injectable()
    class Repos {
      private readonly owners = ['ada', 'alan', 'grace'];

      @ResourceTemplate({ uriTemplate: 'repos://{owner}', complete: { owner: 'completeOwner' } })
      repo({ owner }: { owner: string }) {
        return owner;
      }

      completeOwner(value: string) {
        return this.owners.filter((o) => o.startsWith(value));
      }
    }
    @Module({ imports: [McpModule.forRoot({ name: 'x', version: '1' })], providers: [Repos] })
    class Completing {}

    const app2 = await Bunavel.create(Completing);

    await app2.init();
    expect(
      await (
        await McpTestClient.create(app2)
      ).complete({ resourceTemplate: 'repos://{owner}' }, { name: 'owner', value: 'a' }),
    ).toEqual({
      values: ['ada', 'alan'],
      total: 2,
      hasMore: false,
    });
    await app2.close();
  });

  test('a method name that is no method fails at boot', async () => {
    @Injectable()
    class Broken {
      @ResourceTemplate({ uriTemplate: 'repos://{owner}', complete: { owner: 'nope' } })
      repo() {}
    }
    @Module({ imports: [McpModule.forRoot({ name: 'x', version: '1' })], providers: [Broken] })
    class BrokenModule {}

    const quiet = spyOn(console, 'error').mockImplementation(() => {});
    const app2 = await Bunavel.create(BrokenModule);

    await expect(app2.init()).rejects.toThrow(
      'complete.owner names "nope", which is not a method of Broken',
    );
    quiet.mockRestore();
    await app2.close().catch(() => {});
  });
});
