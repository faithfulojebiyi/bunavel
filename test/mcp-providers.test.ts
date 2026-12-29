// Primitives on providers under any token, inherited and re-decorated methods, HTTP filters,
// streamed calls inside a scope the middleware opened, and canonical Mcp-Param-* integers.
import { expect, test } from 'bun:test';
import {
  type Application,
  Bunavel,
  Catch,
  inject,
  Injectable,
  Module,
  NotFoundException,
  Scope,
} from 'bunavel';
import { type McpExecutionContext, McpModule, Tool } from 'bunavel/mcp';
import { McpTestClient } from 'bunavel/mcp/testing';
import { checkParamHeaders } from '../packages/mcp/src/utils/param-headers';

const boot = async (providers: Array<unknown>, setup?: (app: Application) => void) => {
  @Module({
    imports: [McpModule.forRoot({ name: 'x', version: '1', http: { responseMode: 'auto' } })],
    providers: providers as never,
  })
  class AppModule {}

  const app = await Bunavel.create(AppModule);

  setup?.(app);
  await app.init();

  return app;
};

test('a provider under a string token serves its primitives', async () => {
  class Tools {
    @Tool()
    hello() {
      return 'hi';
    }
  }

  const app = await boot([{ provide: 'TOOLS', useClass: Tools }]);
  const mcp = await McpTestClient.create(app);

  expect((await mcp.callTool('hello')).content).toEqual([{ type: 'text', text: 'hi' }]);
  await app.close();
});

test('a subclass can re-decorate an overridden method', async () => {
  class Base {
    @Tool({ name: 'run', description: 'base' })
    run() {
      return 'base';
    }
  }

  @Injectable()
  class Child extends Base {
    @Tool({ name: 'run', description: 'child' })
    override run() {
      return 'child';
    }
  }

  const app = await boot([Child]);
  const mcp = await McpTestClient.create(app);

  expect(await mcp.listTools()).toEqual([expect.objectContaining({ description: 'child' })]);
  expect((await mcp.callTool('run')).content).toEqual([{ type: 'text', text: 'child' }]);
  await app.close();
});

test('an HTTP filter answering with a Response leaves a tool failure an error', async () => {
  @Injectable()
  class Failing {
    @Tool()
    lookup(): string {
      throw new NotFoundException('no such thing');
    }
  }

  @Catch()
  class HttpFilter {
    catch() {
      return Response.json({ error: 'nope' }, { status: 500 });
    }
  }

  const app = await boot([Failing], (a) => a.useGlobalFilters(new HttpFilter()));
  const result = await (await McpTestClient.create(app)).callTool('lookup');

  expect(result.isError).toBe(true);
  expect(JSON.stringify(result.content)).toContain('no such thing');
  await app.close();
});

test('a streamed call keeps a scope the middleware opened until it settles', async () => {
  const events: string[] = [];

  @Injectable({ scope: Scope.REQUEST })
  class Connection {
    onRequestDestroy() {
      events.push('destroyed');
    }
  }

  // A request-scoped global filter makes the app run every mount inside a request scope.
  @Injectable({ scope: Scope.REQUEST })
  @Catch()
  class ScopedFilter {
    catch(error: unknown) {
      throw error;
    }
  }

  @Injectable({ scope: Scope.REQUEST })
  class Slow {
    readonly conn = inject(Connection);

    @Tool()
    async slow(_: unknown, ctx: McpExecutionContext) {
      ctx.reportProgress(1, 2);
      await Bun.sleep(50);
      events.push('finished');

      return 'ok';
    }
  }

  const app = await boot([Connection, Slow, ScopedFilter], (a) => {
    a.useGlobalFilters(ScopedFilter);
    a.use((_ctx: unknown, next: () => unknown) => next());
  });
  const result = await (
    await McpTestClient.create(app)
  ).callTool('slow', {}, { progressToken: 't' });

  expect(result.content).toEqual([{ type: 'text', text: 'ok' }]);
  await Bun.sleep(20);
  expect(events.indexOf('finished')).toBeLessThan(events.indexOf('destroyed'));
  await app.close();
});

test('Mcp-Param-* integers compare as numbers, from a plain decimal only', () => {
  const declared = [{ name: 'Region-Id', path: ['region_id'], type: 'integer' as const }];
  const check = (header: string, value: unknown) =>
    checkParamHeaders(declared, new Headers({ 'mcp-param-region-id': header }), {
      region_id: value,
    });

  // As the reference SDK compares them: a decimal naming the same number agrees.
  for (const header of ['16', '16.0', '016']) expect(check(header, 16)).toBeUndefined();

  for (const header of ['0x10', '1.6e1', '+16', '17'])
    expect(check(header, 16)).toContain('header names');

  // Past the safe range an integer has no header form to compare.
  expect(check('9007199254740993', 9007199254740992)).toContain('no header form');
  // An object or array argument can't be named by a header at all.
  expect(check('16', [16])).toContain('not a primitive');
  // An absent argument expects no header; one sent anyway is ignored.
  expect(check('16', undefined)).toBeUndefined();
});

test('Mcp-Param-* strings: a number body agrees only with its own text', () => {
  const declared = [{ name: 'Region', path: ['region'], type: 'string' as const }];
  const check = (header: string, value: unknown) =>
    checkParamHeaders(declared, new Headers({ 'mcp-param-region': header }), { region: value });

  // A coercing schema (z.coerce.string()) would take 123: the header must still name it.
  expect(check('123', 123)).toBeUndefined();
  expect(check('us', 123)).toContain('header names');
  expect(check('us', ['eu'])).toContain('not a primitive');
  // Only a complete sentinel is Base64: this plain value is compared as is.
  expect(check('=?base64?abc', '=?base64?abc')).toBeUndefined();
});

test('Mcp-Param-*: no header form, stray bytes or a loose Base64 tail get through', () => {
  const declared = [{ name: 'Region', path: ['region'], type: 'string' as const }];
  const check = (headers: Record<string, string>, value: unknown) =>
    checkParamHeaders(declared, new Headers(headers), { region: value });

  // A number with no header form is refused even with no header (z.coerce.string() takes it).
  expect(check({}, 1e21)).toContain('no header form');
  expect(check({}, Infinity)).toContain('no header form');
  // A non-breaking space is part of the value, not whitespace to drop.
  expect(check({ 'mcp-param-region': ' eu' }, 'eu')).toBeDefined();
  // Only canonical Base64: `YWJ=` would decode to "ab", whose form is `YWI=`.
  expect(check({ 'mcp-param-region': '=?base64?YWJ=?=' }, 'ab')).toContain('invalid value');
  expect(check({ 'mcp-param-region': '=?base64?YWI=?=' }, 'ab')).toBeUndefined();
});
