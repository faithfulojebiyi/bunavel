import { inject, ModuleRef } from '@bunavel/core';
import { type Binding, type Class, appLogger, isScoped } from '@bunavel/core/internal';
import { getEnhancers, HttpException, type EnhancerDef, type RouteInfo } from '@bunavel/http';
import { cancelsOnDisconnect, GlobalEnhancers } from '@bunavel/http/internal';
import { getPrimitives } from './decorators/define-primitive';
import { primitiveClassOf } from './registry/class-of';
import { bindFilters, bindGuards, bindInterceptors } from './execution/bind-enhancers';
import { inAppModule } from './utils/app-module';
import { compilePrimitive } from './execution/compile-primitive';
import type {
  McpCallKind,
  McpExecutionContext,
  PrimitiveInfo,
} from './execution/mcp-execution-context';
import type { McpPrimitiveDef } from './interfaces/primitive-options.interface';
import {
  callMethod,
  checkNamedCompleters,
  type Instance,
  instanceGetter,
} from './execution/method-binding';
import { MCP_OPTIONS, STDERR_LOGGER } from './mcp.constants';
import { buildEntry } from './registry/build-entry';
import type { McpEntry } from './registry/mcp-entries';
import { RequestStateSigner } from './utils/request-state';

const KIND: Record<McpPrimitiveDef['kind'], McpCallKind> = {
  tool: 'tool',
  resource: 'resource',
  'resource-template': 'resource',
  prompt: 'prompt',
};

const PATH: Record<McpPrimitiveDef['kind'], string> = {
  tool: 'tools',
  resource: 'resources',
  'resource-template': 'resources',
  prompt: 'prompts',
};

export interface ExploredPrimitives {
  entries: McpEntry[];
  /** Some provider or enhancer is request-scoped: each request needs a RequestScope. */
  scoped: boolean;
  /** Guards, interceptors and filters built for primitives (singletons, not stand-ins). */
  enhancers: Set<object>;
}

/**
 * Finds the providers whose methods are @Tool, @Resource, @ResourceTemplate or @Prompt in
 * every module and compiles each with its guards, interceptors and filters (the app's
 * global ones, then the class's, then the method's), as routes get them.
 */
export class McpExplorer {
  private readonly moduleRef = inject(ModuleRef);
  private readonly options = inject(MCP_OPTIONS);
  private readonly logger = appLogger('McpModule', STDERR_LOGGER);
  private readonly globals = inject(GlobalEnhancers);
  readonly signer: RequestStateSigner | undefined =
    this.options.requestStateSecret === undefined
      ? undefined
      : new RequestStateSigner(
          this.options.requestStateSecret,
          this.options.requestStateTtl ?? 600,
        );

  explore(): ExploredPrimitives {
    const out: ExploredPrimitives = { entries: [], scoped: false, enhancers: new Set() };
    const seen = new Set<Function>();

    for (const mod of this.moduleRef.container.modules) {
      for (const [token, record] of mod.records) {
        const cls = primitiveClassOf(token, record);

        if (!cls || seen.has(cls)) continue;

        const defs = getPrimitives(cls);

        if (defs.length === 0) continue;

        seen.add(cls);
        const binding = mod.binding(token) as Binding<Instance>;

        if (binding.scoped) out.scoped = true;

        for (const def of defs) out.entries.push(this.compileMethod(mod, cls, binding, def, out));
      }
    }

    return out;
  }

  private compileMethod(
    mod: ModuleRef,
    cls: Function,
    binding: Binding<Instance>,
    def: McpPrimitiveDef,
    out: ExploredPrimitives,
  ): McpEntry {
    const where = `${cls.name}.${def.key}`;

    this.checkScopes(where, def);

    const enhancers = getEnhancers(cls as Class);
    const pick = (defs: EnhancerDef[], kind: EnhancerDef['kind']) =>
      defs.filter((d) => d.kind === kind).flatMap((d) => d.items);
    const classDefs = enhancers.filter((e) => e.key === undefined);
    const methodDefs = enhancers.filter((e) => e.key === def.key);
    const guards = bindGuards(mod, [
      ...this.globals.guards,
      ...pick(classDefs, 'guard'),
      ...pick(methodDefs, 'guard'),
    ]);
    const interceptors = bindInterceptors(mod, [
      ...this.globals.interceptors,
      ...pick(classDefs, 'interceptor'),
      ...pick(methodDefs, 'interceptor'),
    ]);
    const filters = bindFilters(mod, [
      ...pick(methodDefs, 'filter'),
      ...pick(classDefs, 'filter'),
      ...this.globals.filters,
    ]);

    for (const e of [...guards, ...interceptors, ...filters]) {
      if (isScoped(e)) out.scoped = true;
      else out.enhancers.add(e);
    }

    const metadata = new Map([
      ...pick(classDefs, 'metadata'),
      ...pick(methodDefs, 'metadata'),
    ] as Array<[unknown, unknown]>);
    const route = this.route(cls, def, metadata, mod);
    const step = compilePrimitive({
      call: callMethod(cls, def.key, binding),
      guards,
      interceptors,
      filters,
      onLate: (error, ctx) => this.onLate(error, ctx),
      cancelOnDisconnect: cancelsOnDisconnect(route.metadata, this.globals.cancelOnDisconnect),
    });

    // Completions run behind the primitive's guards (and filters), not its interceptors; a
    // completer named by method runs on the provider instance.
    checkNamedCompleters(cls, def, binding, where);

    const instanceOf = instanceGetter(binding);
    const guarded = compilePrimitive({
      call: (ctx) => ctx._run!(instanceOf(ctx)),
      guards,
      interceptors: [],
      filters,
      onLate: (error, ctx) => this.onLate(error, ctx),
      cancelOnDisconnect: false,
    });

    return buildEntry(
      def,
      where,
      { step, guarded },
      this.info(def, route),
      this.options.schemaConverter,
    );
  }

  /**
   * A primitive registered at runtime (McpRegistry), as a function: the app's global
   * guards, interceptors and filters run around it.
   */
  compileFunction(
    def: McpPrimitiveDef,
    handler: (input: never, ctx: McpExecutionContext) => unknown,
  ): { entry: McpEntry; scoped: boolean } {
    const mod = this.moduleRef;

    this.checkScopes(def.key, def);

    const route = this.route(handler, def, new Map(), mod);

    // Global enhancers passed as instances get lifecycle hooks too (a class is built, and so
    // tracked, by the container).
    for (const item of [
      ...this.globals.guards,
      ...this.globals.interceptors,
      ...this.globals.filters,
    ])
      if (typeof item === 'object' && item !== null) mod.container.track(item);

    // Each built where it sees the app's providers (see inAppModule).
    const each = <T>(items: readonly unknown[], bind: (m: ModuleRef, i: unknown[]) => T[]) =>
      items.map((item) => inAppModule(mod, (m) => bind(m, [item])[0]!));
    const guards = each(this.globals.guards, bindGuards);
    const filters = each(this.globals.filters, bindFilters);
    const interceptors = each(this.globals.interceptors, bindInterceptors);
    const onLate = (error: unknown, ctx: McpExecutionContext) => this.onLate(error, ctx);
    const step = compilePrimitive({
      call: (ctx) => handler(ctx.input as never, ctx),
      guards,
      interceptors,
      filters,
      onLate,
      cancelOnDisconnect: this.globals.cancelOnDisconnect,
    });

    if ('complete' in def.options)
      for (const [arg, completer] of Object.entries(def.options.complete ?? {}))
        if (typeof completer !== 'function')
          throw new TypeError(
            `McpRegistry ${def.kind} ${def.key}: complete.${arg} must be a function (no class to name a method of)`,
          );

    const guarded = compilePrimitive({
      call: (ctx) => ctx._run!(undefined),
      guards,
      interceptors: [],
      filters,
      onLate,
      cancelOnDisconnect: false,
    });

    const entry = buildEntry(
      def,
      `McpRegistry ${def.kind} ${def.key}`,
      { step, guarded },
      this.info(def, route),
      this.options.schemaConverter,
    );

    // A request-scoped global enhancer needs a RequestScope per call.
    return { entry, scoped: [...guards, ...interceptors, ...filters].some(isScoped) };
  }

  private route(
    controller: Function,
    def: McpPrimitiveDef,
    metadata: Map<unknown, unknown>,
    mod: ModuleRef,
  ): RouteInfo {
    const id =
      def.kind === 'resource'
        ? def.options.uri
        : def.kind === 'resource-template'
          ? def.options.uriTemplate
          : (def.options.name ?? def.key);

    return {
      controller,
      handler: def.key,
      method: KIND[def.kind].toUpperCase(),
      path: `${PATH[def.kind]}/${id}`,
      metadata,
      app: mod.container,
    };
  }

  private info(def: McpPrimitiveDef, route: RouteInfo): PrimitiveInfo {
    return { kind: KIND[def.kind], name: def.options.name ?? def.key, route, signer: this.signer };
  }

  // Scopes are enforced by the auth gate: without `auth` they would silently allow everyone.
  private checkScopes(where: string, def: McpPrimitiveDef): void {
    if (this.options.auth || !def.options.scopes?.length) return;

    this.logger.warn(
      `${where} declares scopes, but McpModule has no auth option: they are not enforced`,
    );
  }

  // An HttpException left by work an abort left running: an answer nobody waits for.
  private onLate(error: unknown, ctx: McpExecutionContext): void {
    if (error instanceof HttpException) return;

    if (ctx.http) this.globals.onUnhandled(error, ctx.http);
    else
      console.error(`[bunavel] MCP ${ctx.kind} ${ctx.name} failed after it was cancelled:`, error);
  }
}
