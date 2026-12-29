// Runtime registration: enhancers built for a primitive registered after boot get their hooks
// before it runs, instance enhancers get theirs, a failed hook takes the primitive away, and a
// listen leaves out a kind the server has none of.
import { expect, test } from 'bun:test';
import { Bunavel, Injectable, inject, Module } from 'bunavel';
import { McpModule, McpRegistry } from 'bunavel/mcp';
import { McpTestClient } from 'bunavel/mcp/testing';

class Ready {
  private initialised = false;

  async onModuleInit() {
    await Bun.sleep(50);
    this.initialised = true;
  }

  canActivate() {
    return this.initialised;
  }
}

class Broken {
  onModuleInit() {
    throw new Error('no config');
  }

  canActivate() {
    return true;
  }
}

@Module({ imports: [McpModule.forRoot({ name: 'x', version: '1' })] })
class Bare {}

const text = async (mcp: McpTestClient, name: string) => {
  const result = await mcp.callTool(name);

  return result.isError ? 'error' : result.content;
};

test('a primitive registered after boot runs only once its enhancers are initialised', async () => {
  const app = await Bunavel.create(Bare);

  app.useGlobalGuards(Ready);
  await app.init();

  const mcp = await McpTestClient.create(app);

  app.get(McpRegistry).registerTool({ name: 'late' }, () => 'late!');
  // Called at once: it waits for the guard's async onModuleInit.
  expect(await text(mcp, 'late')).toEqual([{ type: 'text', text: 'late!' }]);
  await app.close();
});

test('a global enhancer passed as an instance gets its hooks with only runtime primitives', async () => {
  const app = await Bunavel.create(Bare);

  app.useGlobalGuards(new Ready());
  app.get(McpRegistry).registerTool({ name: 'early' }, () => 'early!');
  await app.init();

  const mcp = await McpTestClient.create(app);

  expect(await text(mcp, 'early')).toEqual([{ type: 'text', text: 'early!' }]);
  await app.close();
});

test('a primitive whose enhancer hook fails is taken away again', async () => {
  const app = await Bunavel.create(Bare);

  app.useGlobalGuards(Broken);
  await app.init();

  const mcp = await McpTestClient.create(app);

  app.get(McpRegistry).registerTool({ name: 'doomed' }, () => 'never');
  await Bun.sleep(20);
  // No tool left: the server no longer offers tools.
  await expect(mcp.listTools()).rejects.toThrow('Method not found');
  await app.close();
});

test('a listen leaves out a kind the server has none of', async () => {
  const app = await Bunavel.create(Bare);

  await app.init();

  const mcp = await McpTestClient.create(app);
  const sub = await mcp.listen({ toolsListChanged: true });

  const ack = (await sub.next()) as { params: { notifications: unknown } };

  expect(ack.params.notifications).toEqual({});
  sub.close();
  await app.close();
});

test('a second registration while the hooks run waits for them too', async () => {
  const app = await Bunavel.create(Bare);

  app.useGlobalGuards(Ready);
  await app.init();

  const mcp = await McpTestClient.create(app);
  const registry = app.get(McpRegistry);

  registry.registerTool({ name: 'a' }, () => 'a!');
  registry.registerTool({ name: 'b' }, () => 'b!');
  expect(await text(mcp, 'b')).toEqual([{ type: 'text', text: 'b!' }]);
  await app.close();
});

test('a later registration behind a failed hook is taken away too', async () => {
  const app = await Bunavel.create(Bare);

  app.useGlobalGuards(Broken);
  await app.init();

  const mcp = await McpTestClient.create(app);
  const registry = app.get(McpRegistry);

  registry.registerTool({ name: 'a' }, () => 'a!');
  await Bun.sleep(20);
  registry.registerTool({ name: 'b' }, () => 'b!');
  await Bun.sleep(20);
  await expect(mcp.listTools()).rejects.toThrow('Method not found');
  await app.close();
});

test('a registration that throws leaves its enhancers for the next one to hook', async () => {
  const app = await Bunavel.create(Bare);

  app.useGlobalGuards(new Ready());
  await app.init();

  const mcp = await McpTestClient.create(app);
  const registry = app.get(McpRegistry);

  expect(() => registry.registerTool({ name: 'bad name!!' }, () => 'x')).toThrow();
  registry.registerTool({ name: 'ok' }, () => 'ok!');
  expect(await text(mcp, 'ok')).toEqual([{ type: 'text', text: 'ok!' }]);
  await app.close();
});

@Injectable()
class Auth {
  allowed = true;
}

@Injectable()
class NeedsAuth {
  private readonly auth = inject(Auth);

  canActivate() {
    return this.auth.allowed;
  }
}

@Module({ imports: [McpModule.forRoot({ name: 'x', version: '1' })], providers: [Auth] })
class WithAuth {}

test("a global enhancer of a runtime primitive can inject the app's providers", async () => {
  const app = await Bunavel.create(WithAuth);

  app.useGlobalGuards(NeedsAuth);
  await app.init();

  const mcp = await McpTestClient.create(app);

  app.get(McpRegistry).registerTool({ name: 'guarded' }, () => 'in');
  expect(await text(mcp, 'guarded')).toEqual([{ type: 'text', text: 'in' }]);
  await app.close();
});
