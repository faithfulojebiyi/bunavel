// What McpModule builds for the app sees the app: a verifier class injects the root module's
// providers (and is built at boot), and an interceptor that calls next() twice re-runs the
// method on the same parsed input.
import { expect, test } from 'bun:test';
import { Bunavel, Injectable, inject, Module, UseInterceptors } from 'bunavel';
import { type AuthInfo, McpModule, Tool } from 'bunavel/mcp';
import { McpTestClient } from 'bunavel/mcp/testing';
import { Test } from 'bunavel/testing';
import { z } from 'zod';

@Injectable()
class Introspection {
  check(token: string): AuthInfo | null {
    return token === 'good'
      ? {
          token,
          clientId: 'app',
          scopes: [],
          expiresAt: Math.floor(Date.now() / 1000) + 3600,
          resource: 'https://mcp.example.com/mcp',
        }
      : null;
  }
}

@Injectable()
class TokenVerifier {
  private readonly introspection = inject(Introspection);

  verifyAccessToken(token: string) {
    return this.introspection.check(token);
  }
}

const auth = (verifier: typeof TokenVerifier) => ({
  verifier,
  resource: 'https://mcp.example.com/mcp',
  authorizationServers: ['https://auth.example.com'],
});

@Injectable()
class Echo {
  @Tool()
  hello() {
    return 'hi';
  }
}

@Module({
  imports: [
    McpModule.forRoot({
      name: 'x',
      version: '1',
      auth: {
        verifier: TokenVerifier,
        resource: 'https://mcp.example.com/mcp',
        authorizationServers: ['https://auth.example.com'],
      },
    }),
  ],
  providers: [Echo, Introspection],
})
class AuthApp {}

test("a verifier class can inject the app module's providers", async () => {
  const app = await Bunavel.create(AuthApp);

  await app.init();

  const mcp = await McpTestClient.create(app, { headers: { authorization: 'Bearer good' } });

  expect((await mcp.callTool('hello')).content).toEqual([{ type: 'text', text: 'hi' }]);
  await app.close();
});

class Retry {
  async intercept(_ctx: unknown, next: () => Promise<unknown>) {
    try {
      return await next();
    } catch {
      return next();
    }
  }
}

let failOnce = true;

@Injectable()
class Flaky {
  @Tool({ inputSchema: z.object({ n: z.string().transform(Number) }) })
  @UseInterceptors(Retry)
  double({ n }: { n: number }) {
    if (failOnce) {
      failOnce = false;
      throw new Error('once');
    }

    return String(n * 2);
  }
}

@Module({ imports: [McpModule.forRoot({ name: 'x', version: '1' })], providers: [Flaky] })
class RetryApp {}

test('an interceptor calling next() again does not re-parse the parsed input', async () => {
  const app = await Bunavel.create(RetryApp);

  await app.init();

  const mcp = await McpTestClient.create(app);

  expect((await mcp.callTool('double', { n: '5' })).content).toEqual([
    { type: 'text', text: '10' },
  ]);
  await app.close();
});

test('a verifier is built where McpModule was configured: under a testing module', async () => {
  const testing = await Test.createTestingModule({ imports: [AuthApp] }).compile();
  const app = testing.createNestApplication();

  await app.init();

  const mcp = await McpTestClient.create(app, { headers: { authorization: 'Bearer good' } });

  expect((await mcp.callTool('hello')).content).toEqual([{ type: 'text', text: 'hi' }]);
  await app.close();
});

@Module({
  imports: [McpModule.forRoot({ name: 'x', version: '1', auth: auth(TokenVerifier) })],
  providers: [Echo, Introspection],
})
class Feature {}

@Module({ imports: [Feature] })
class FeatureApp {}

test('a verifier is built where McpModule was configured: in a feature module', async () => {
  const app = await Bunavel.create(FeatureApp);

  await app.init();

  const mcp = await McpTestClient.create(app, { headers: { authorization: 'Bearer good' } });

  expect((await mcp.callTool('hello')).content).toEqual([{ type: 'text', text: 'hi' }]);
  await app.close();
});

@Module({ imports: [McpModule.forRoot({ name: 'x', version: '1', auth: auth(TokenVerifier) })] })
class Unbuildable {}

test('a verifier that cannot be built fails the boot', async () => {
  await expect(Bunavel.create(Unbuildable)).rejects.toThrow('Cannot resolve Introspection');
});

test('a scheme-less auth.resource is refused at boot', () => {
  expect(() =>
    McpModule.forRoot({
      name: 'x',
      version: '1',
      auth: { ...auth(TokenVerifier), resource: 'localhost:3000/mcp' },
    }),
  ).toThrow('absolute http(s) URL');
});

@Injectable()
class Regional {
  @Tool({ inputSchema: z.object({ region: z.string().meta({ 'x-mcp-header': 'Region' }) }) })
  regional({ region }: { region: string }) {
    return region;
  }
}

@Module({ imports: [McpModule.forRoot({ name: 'x', version: '1' })], providers: [Regional] })
class HeaderApp {}

test('header-mirrored arguments: a BOM is kept, a wrong type is refused', async () => {
  const app = await Bunavel.create(HeaderApp);

  await app.init();

  // No listTools() first: the client looks the header up itself.
  const mcp = await McpTestClient.create(app);

  expect((await mcp.callTool('regional', { region: '\uFEFFeu' })).content).toEqual([
    { type: 'text', text: '\uFEFFeu' },
  ]);

  // Header and body agree on "123": the input schema refuses the number itself.
  const typed = await mcp.callTool('regional', { region: 123 });

  expect(typed.isError).toBe(true);
  expect(JSON.stringify(typed.content)).toContain('Input validation error');

  // An array no header can name: refused before validation (a coercing schema would take it).
  const listed = await mcp.callTool('regional', { region: ['eu'] }).catch((e: Error) => e.message);

  expect(String(listed)).toContain('arguments.region is not a primitive');
  await app.close();
});
