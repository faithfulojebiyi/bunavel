import { Module, type DynamicModule, type ModuleImport, type Token } from '@bunavel/core';
import type { McpModuleOptions } from './interfaces/mcp-module-options.interface';
import { MCP_OPTIONS } from './mcp.constants';
import { checkOptions, MCP_EXPORTS, MCP_PROVIDERS } from './mcp.providers';

@Module({})
export class McpModule {
  /**
   * Serves the app's @Tool, @Resource, @ResourceTemplate and @Prompt methods as a Model
   * Context Protocol server: Streamable HTTP at `/mcp` (2026-07-28, and 2025-era clients
   * statelessly), and stdio through `McpStdio`. Global: `inject(McpRegistry)`,
   * `inject(McpNotifier)` anywhere.
   *
   *   McpModule.forRoot({ name: 'notes', version: '1.0.0' })
   */
  static forRoot(options: McpModuleOptions): DynamicModule {
    return {
      module: McpModule,
      global: true,
      providers: [{ provide: MCP_OPTIONS, useValue: checkOptions(options) }, ...MCP_PROVIDERS],
      exports: MCP_EXPORTS,
    };
  }

  /**
   * forRoot() with options from other providers:
   *
   *   McpModule.forRootAsync({ inject: [Config], useFactory: (c: Config) => ({ name: 'notes', version: c.version }) })
   */
  static forRootAsync(options: {
    imports?: ModuleImport[];
    inject?: Token[];
    useFactory: (...deps: never[]) => McpModuleOptions | Promise<McpModuleOptions>;
  }): DynamicModule {
    const factory = options.useFactory as (
      ...deps: unknown[]
    ) => McpModuleOptions | Promise<McpModuleOptions>;

    return {
      module: McpModule,
      global: true,
      imports: options.imports ?? [],
      providers: [
        {
          provide: MCP_OPTIONS,
          inject: options.inject ?? [],
          useFactory: async (...deps: unknown[]) => checkOptions(await factory(...deps)),
        },
        ...MCP_PROVIDERS,
      ],
      exports: MCP_EXPORTS,
    };
  }
}
