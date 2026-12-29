import { inject, ModuleRef } from '@bunavel/core';
import { Context, Mount, type Mountable, type RouteInfo } from '@bunavel/http';
import type { Server } from 'bun';
import { DEFAULT_PATH, MCP_OPTIONS } from './mcp.constants';
import { McpRegistry } from './mcp-registry';
import { McpHttpHandler } from './transport/http-handler';

/**
 * Serves the Streamable HTTP endpoint (default `/mcp`) on the app's route table. app.use()
 * and module middleware run first (their Context reaches calls as `ctx.http`); guards,
 * interceptors and filters run per tool, resource and prompt instead.
 */
@Mount()
export class McpMount implements Mountable {
  private readonly options = inject(MCP_OPTIONS);
  private readonly handler = inject(McpHttpHandler);
  private readonly registry = inject(McpRegistry);
  private readonly app: object = inject(ModuleRef).container;
  readonly exact = true;
  private info: RouteInfo | undefined;

  get path(): string | null {
    const path = this.options.path;

    return path === false ? null : (path ?? DEFAULT_PATH);
  }

  async fetch(req: Request, server: Server<unknown>, ctx?: Context): Promise<Response> {
    await this.registry.ensureExplored();

    const info = (this.info ??= {
      controller: McpMount,
      handler: 'mcp',
      method: 'POST',
      path: this.path ?? DEFAULT_PATH,
      metadata: new Map(),
      app: this.app,
    });

    return this.handler.handle(ctx ?? new Context(req as Context['req'], server, info));
  }

  /** Ends open subscription streams with their final result before the server stops. */
  beforeApplicationShutdown(): void {
    this.handler.closeAll();
  }
}
