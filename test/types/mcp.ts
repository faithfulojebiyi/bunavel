// Typechecked by tsconfig.types.json: what the MCP decorators and options accept and refuse.
import { Injectable, Module, type CanActivate } from 'bunavel';
import {
  McpExecutionContext,
  McpModule,
  McpRegistry,
  Prompt,
  Resource,
  ResourceTemplate,
  Tool,
  type McpModuleOptions,
} from 'bunavel/mcp';
import { McpTestClient } from 'bunavel/mcp/testing';
import { z } from 'zod';

@Injectable()
export class Tools {
  @Tool({ inputSchema: z.object({ q: z.string() }), annotations: { readOnlyHint: true } })
  search({ q }: { q: string }, ctx: McpExecutionContext) {
    ctx.reportProgress(1);

    return q;
  }

  @Resource({ uri: 'config://app' })
  config() {
    return {};
  }

  @ResourceTemplate({ uriTemplate: 'notes://{id}', complete: { id: async () => ['1'] } })
  note({ id }: { id: string }) {
    return id;
  }

  @Prompt({ argsSchema: z.object({ code: z.string() }) })
  review({ code }: { code: string }) {
    return code;
  }
}

export class McpGuard implements CanActivate<McpExecutionContext> {
  canActivate(ctx: McpExecutionContext) {
    return ctx.getType() === 'mcp' && ctx.authInfo?.scopes.includes('x') === true;
  }
}

// @ts-expect-error: a resource needs its uri.
Resource({});

// @ts-expect-error: a resource template needs its uriTemplate.
ResourceTemplate({ uri: 'x://y' });

// @ts-expect-error: name and version are required.
export const missing: McpModuleOptions = { path: '/mcp' };

export const options: McpModuleOptions = {
  name: 'x',
  version: '1',
  path: false,
  http: { legacy: 'reject', responseMode: 'json', allowedOrigins: false },
  filter: (all, serving) => ({ tools: serving.era === 'modern' ? all.tools : [] }),
  // @ts-expect-error: cacheScope is 'public' or 'private'.
  cache: { ttlMs: 1, cacheScope: 'everyone' },
};

@Module({ imports: [McpModule.forRoot(options)], providers: [Tools] })
export class AppModule {}

export async function usage(registry: McpRegistry, client: McpTestClient) {
  const off = registry.registerTool({ name: 'echo' }, (input: { text: string }) => input.text);

  off();

  const result = await client.callTool('search', { q: 'x' });
  const blocks: unknown[] = result.content;

  return blocks;
}
