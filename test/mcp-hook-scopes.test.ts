// Enhancers of MCP primitives get their lifecycle hooks wherever they come from: transient
// guards (global or per tool) and what they inject, and global guards of runtime primitives
// bound in the app's root module even when McpModule comes through a shared module.
import { expect, test } from 'bun:test';
import { Bunavel, Injectable, inject, Module, Scope, UseGuards } from 'bunavel';
import { McpModule, McpRegistry, Tool } from 'bunavel/mcp';
import { McpTestClient } from 'bunavel/mcp/testing';

const text = async (mcp: McpTestClient, name: string) => {
  const result = await mcp.callTool(name);

  return result.isError ? 'error' : result.content;
};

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

@Module({ imports: [McpModule.forRoot({ name: 'x', version: '1' })], exports: [McpModule] })
class Shared {}

@Module({ imports: [Shared], providers: [Auth] })
class App {}

test('a runtime primitive binds global enhancers in the root module, through a shared module', async () => {
  const app = await Bunavel.create(App);

  app.useGlobalGuards(NeedsAuth);
  await app.init();

  const mcp = await McpTestClient.create(app);

  app.get(McpRegistry).registerTool({ name: 'in' }, () => 'in!');
  expect(await text(mcp, 'in')).toEqual([{ type: 'text', text: 'in!' }]);
  await app.close();
});

@Injectable({ scope: Scope.TRANSIENT })
class TransientReady {
  private ready = false;

  onModuleInit() {
    this.ready = true;
  }

  canActivate() {
    return this.ready;
  }
}

@Module({ imports: [McpModule.forRoot({ name: 'x', version: '1' })] })
class Bare {}

test('a transient global guard of a runtime primitive gets its hooks', async () => {
  const app = await Bunavel.create(Bare);

  app.useGlobalGuards(TransientReady);
  await app.init();

  const mcp = await McpTestClient.create(app);

  app.get(McpRegistry).registerTool({ name: 'late' }, () => 'late!');
  expect(await text(mcp, 'late')).toEqual([{ type: 'text', text: 'late!' }]);
  await app.close();
});

const destroyed: string[] = [];

@Injectable({ scope: Scope.TRANSIENT })
class Dep {
  ready = false;

  onModuleInit() {
    this.ready = true;
  }

  onModuleDestroy() {
    destroyed.push('dep');
  }
}

@Injectable()
class UsesDep {
  private readonly dep = inject(Dep);

  canActivate() {
    return this.dep.ready;
  }
}

@Injectable()
class Tools {
  @Tool()
  @UseGuards(UsesDep)
  guarded() {
    return 'through';
  }
}

@Module({
  imports: [McpModule.forRoot({ name: 'x', version: '1' })],
  providers: [Tools, Dep],
})
class WithDep {}

test('a transient a tool guard injects gets its hooks, start and end', async () => {
  const app = await Bunavel.create(WithDep);

  await app.init();

  const mcp = await McpTestClient.create(app);

  expect(await text(mcp, 'guarded')).toEqual([{ type: 'text', text: 'through' }]);
  await app.close();
  expect(destroyed).toContain('dep');
});
