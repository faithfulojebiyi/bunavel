import { inject, ModuleRef } from '@bunavel/core';
import type { McpExecutionContext } from './execution/mcp-execution-context';
import type {
  PromptOptions,
  ResourceOptions,
  ResourceTemplateOptions,
  ToolOptions,
} from './interfaces/primitive-options.interface';
import { McpExplorer } from './mcp.explorer';
import { McpNotifier } from './mcp-notifier';
import { appLogger } from '@bunavel/core/internal';
import { STDERR_LOGGER } from './mcp.constants';
import { shadowedTemplates } from './registry/shadowed-templates';
import { PrimitiveStore } from './registry/primitive-store';
import { after, LateHooks } from './registry/late-hooks';
import type { McpEntry } from './registry/mcp-entries';

type Handler<I> = (input: I, ctx: McpExecutionContext) => unknown;

/**
 * Every tool, resource, resource template and prompt the app serves: the decorated methods
 * found at boot, plus what is registered at runtime. Lists keep registration order, so
 * `tools/list` is deterministic, as the spec asks.
 *
 *   const off = inject(McpRegistry).registerTool({ name: 'echo', inputSchema }, ({ text }) => text);
 *   off(); // removes it; subscribed clients hear notifications/tools/list_changed
 */
export class McpRegistry extends PrimitiveStore {
  private readonly explorer = inject(McpExplorer);
  private readonly notifier = inject(McpNotifier);
  private readonly moduleRef = inject(ModuleRef);
  private readonly logger = appLogger('McpModule', STDERR_LOGGER);
  private explored = false;
  private exploring: Promise<void> | undefined;
  private unhooked = new Set<unknown>();
  private compileError: unknown;
  private readonly late = new LateHooks(
    () => this.moduleRef.container.instantiated,
    (instances) => this.hook(instances),
  );
  private readonly pending: Array<{ compile: () => void }> = [];
  /** @internal Some provider or enhancer is request-scoped. */
  scoped = false;

  /** Finds the decorated primitives once the app's global enhancers (useGlobal*()) are set. */
  onApplicationBootstrap(): Promise<void> {
    return this.ensureExplored();
  }

  /**
   * @internal Finds the decorated primitives, once (before the first request at the latest),
   * and compiles what was registered before that. Enhancers built only for primitives get
   * their onModuleInit and onApplicationBootstrap, awaited, each at most once.
   */
  ensureExplored(): Promise<void> {
    // A failure (a throwing hook) isn't kept: a retried init() runs the hooks again.
    return (this.exploring ??= this.explore().catch((error: unknown) => {
      this.exploring = undefined;
      throw error;
    }));
  }

  private async explore(): Promise<void> {
    const container = this.moduleRef.container;

    // Primitives are found and compiled once, and a failure there is kept (a retry would see a
    // half-built registry); only their enhancers' hooks are retried.
    if (this.compileError) throw this.compileError;

    if (!this.explored)
      try {
        withTransients(container, () => this.findAndCompile(container));
      } catch (error) {
        this.compileError = error;
        throw error;
      }

    await this.hook(this.unhooked);
    this.unhooked = new Set();
  }

  /** Runs onModuleInit, then onApplicationBootstrap, on `instances` (each at most once). */
  private async hook(instances: Set<unknown>): Promise<void> {
    if (instances.size === 0) return;

    const container = this.moduleRef.container;

    await container.runHook('onModuleInit', undefined, { only: instances });
    await container.runHook('onApplicationBootstrap', undefined, { only: instances });
  }

  private findAndCompile(container: ModuleRef['container']): void {
    const before = container.instantiated.length;
    const explored = this.explorer.explore();

    for (const enhancer of explored.enhancers) container.track(enhancer);

    this.scoped = explored.scoped;

    // Every explored primitive is added and every registration compiled, so one clash or bad
    // registration doesn't hide the others' errors (a decorated primitive that fails to compile
    // fails explore() itself, first).
    const failures: unknown[] = [];

    const attempt = (work: () => void) => {
      try {
        work();
      } catch (error) {
        failures.push(error);
      }
    };

    for (const entry of explored.entries) attempt(() => this.add(entry));

    for (const pending of this.pending.splice(0)) attempt(pending.compile);

    for (const error of failures.slice(1)) this.logger.error('MCP registration failed', error);

    if (failures.length > 0) throw failures[0];

    for (const warning of shadowedTemplates(this.resources, this.resourceTemplates))
      this.logger.warn(warning);

    // After the pending compile, so enhancers built for those primitives get hooks too.
    this.unhooked = new Set(container.instantiated.slice(before));
    this.explored = true;
  }

  /** Adds a tool at runtime. Returns a function that removes it. */
  registerTool<I = Record<string, unknown>>(
    options: ToolOptions & { name: string },
    handler: Handler<I>,
  ): () => void {
    return this.register({ kind: 'tool', key: options.name, options }, handler);
  }

  /** Adds a resource at runtime. Returns a function that removes it. */
  registerResource(
    options: ResourceOptions & { name: string },
    handler: Handler<Record<string, never>>,
  ): () => void {
    return this.register({ kind: 'resource', key: options.name, options }, handler);
  }

  /** Adds a resource template at runtime. Returns a function that removes it. */
  registerResourceTemplate<I = Record<string, string>>(
    options: ResourceTemplateOptions & { name: string },
    handler: Handler<I>,
  ): () => void {
    return this.register({ kind: 'resource-template', key: options.name, options }, handler);
  }

  /** Adds a prompt at runtime. Returns a function that removes it. */
  registerPrompt<I = Record<string, string>>(
    options: PromptOptions & { name: string },
    handler: Handler<I>,
  ): () => void {
    return this.register({ kind: 'prompt', key: options.name, options }, handler);
  }

  private register(
    def: Parameters<McpExplorer['compileFunction']>[0],
    handler: Handler<never>,
  ): () => void {
    let entry: McpEntry | undefined;
    let removed = false;

    const compile = () => {
      const compiled = this.explorer.compileFunction(def, handler);

      entry = compiled.entry;

      if (compiled.scoped) this.scoped = true;

      this.add(entry);
    };

    // Before boot, compiled with the rest, once the global enhancers are known.
    if (!this.explored) {
      const pending = { compile };

      this.pending.push(pending);

      return () => {
        if (removed) return;

        removed = true;

        const at = this.pending.indexOf(pending);

        if (at >= 0) this.pending.splice(at, 1);
        else if (entry && this.remove(entry)) this.changed(entry);
      };
    }

    // Enhancers first built for it get their hooks; its calls wait for them, and a hook that
    // fails takes it away again (a later registration runs that hook again).
    const ready = this.late.track(() => withTransients(this.moduleRef.container, compile));

    if (ready) {
      const compiled = entry!;

      this.remove(compiled);
      entry = {
        ...compiled,
        step: after(ready, compiled.step),
        guarded: after(ready, compiled.guarded),
      };
      this.add(entry);
      ready.catch((error: unknown) => {
        this.logger.error(`MCP: a lifecycle hook of "${compiled.name}"'s enhancers failed`, error);

        if (!removed && entry && this.remove(entry)) this.changed(entry);

        removed = true;
      });
    }

    this.changed(entry!);

    return () => {
      if (!removed && entry && this.remove(entry)) this.changed(entry);

      removed = true;
    };
  }

  private changed(entry: McpEntry): void {
    if (entry.kind === 'tool') this.notifier.toolsChanged();
    else if (entry.kind === 'prompt') this.notifier.promptsChanged();
    else this.notifier.resourcesChanged();
  }
}

/**
 * Runs `compile` with transients tracked: the ones built for primitives (enhancers, what they
 * inject) live as long as the app and get lifecycle hooks.
 */
function withTransients(container: ModuleRef['container'], compile: () => void): void {
  const before = container.trackTransients;

  container.trackTransients = true;

  try {
    compile();
  } finally {
    container.trackTransients = before;
  }
}
