import { type Binding, handlerMarksWanted, markHandler, scopeOf } from '@bunavel/core/internal';
import type { McpStep } from './compile-primitive';
import type { McpExecutionContext } from './mcp-execution-context';
import type { McpPrimitiveDef } from '../interfaces/primitive-options.interface';

/** A provider instance, read by method name. */
export type Instance = Record<string, unknown>;

/** Calls `cls.key` as `(input, ctx)`; a request-scoped provider is looked up per call. */
export function callMethod(cls: Function, key: string, binding: Binding<Instance>): McpStep {
  const shape = (binding.scoped ? cls.prototype : binding.instance) as Instance;

  if (typeof shape[key] !== 'function') throw new Error(`${cls.name}.${key} is not a method`);

  const instanceOf = instanceGetter(binding);
  const marked = handlerMarksWanted();

  return (ctx) => {
    const instance = instanceOf(ctx);
    const fn = instance[key] as (...args: unknown[]) => unknown;

    if (marked) markHandler(ctx, instance, key);

    return fn.call(instance, ctx.input, ctx);
  };
}

/** The provider instance for a call: per request scope for a request-scoped provider. */
export function instanceGetter(binding: Binding<Instance>): (ctx: McpExecutionContext) => Instance {
  return binding.scoped ? (ctx) => binding.get(scopeOf(ctx)) : () => binding.instance;
}

/** A completer given as a method name must name a method of the class. */
export function checkNamedCompleters(
  cls: Function,
  def: McpPrimitiveDef,
  binding: Binding<Instance>,
  where: string,
): void {
  if (!('complete' in def.options)) return;

  const shape = (binding.scoped ? cls.prototype : binding.instance) as Instance;

  for (const [arg, completer] of Object.entries(def.options.complete ?? {}))
    if (typeof completer === 'string' && typeof shape[completer] !== 'function')
      throw new TypeError(
        `${where}: complete.${arg} names "${completer}", which is not a method of ${cls.name}`,
      );
    else if (typeof completer !== 'string' && typeof completer !== 'function')
      throw new TypeError(`${where}: complete.${arg} must be a function or a method name`);
}
