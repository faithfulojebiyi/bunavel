import type { ModuleRef } from '@bunavel/core';
import type { RegisteredHandler } from './interfaces/registered-task.interface';
import type { HandlerRole } from './interfaces/task-def.interface';
import { getHatchetTasks } from './utils/get-hatchet-tasks';
import { handlerScope } from './utils/handler-scope';
import type { RunningHandlers } from './utils/running-handlers';
import { validate } from './utils/validate';

/** A decorated method of a provider, ready to run. */
export interface FoundHandler extends RegisteredHandler {
  readonly role: HandlerRole;
}

/**
 * Every decorated method of the app's singleton providers. Throws on a decorated class that
 * isn't a singleton.
 */
export function findHandlers(
  modules: ModuleRef['container']['modules'],
  running: RunningHandlers,
): FoundHandler[] {
  const found: FoundHandler[] = [];
  const seen = new Set<object>();

  for (const mod of modules) {
    // A task needs one long-lived instance: fail boot rather than silently never run it.
    for (const { cls, reason } of mod.nonSingletons()) {
      const def = getHatchetTasks(cls)[0];

      if (def)
        throw new Error(
          `Hatchet task "${def.role.contract.name}" is on ${cls.name}.${String(def.key)}, but ${cls.name} is ${reason}. ` +
            'Tasks need a singleton: move the handler to a class without request-scoped dependencies',
        );
    }

    for (const instance of mod.instances()) {
      if (typeof instance !== 'object' || instance === null || seen.has(instance)) continue;

      seen.add(instance);
      const ctor = (instance as { constructor?: unknown }).constructor;

      // Null-prototype values (a module namespace as useValue) have no constructor.
      if (typeof ctor !== 'function') continue;

      for (const { key, role } of getHatchetTasks(ctor)) {
        const method = (instance as Record<string | symbol, unknown>)[key];

        if (typeof method !== 'function') continue;

        found.push({
          role,
          owner: `${ctor.name}.${String(key)}`,
          durable: isDurable(role),
          run: runner(role, (args) => Reflect.apply(method, instance, args), running),
        });
      }
    }
  }

  return found;
}

function runner(
  role: HandlerRole,
  call: (args: unknown[]) => unknown,
  running: RunningHandlers,
): RegisteredHandler['run'] {
  const { name, input: schema } = role.contract;
  const outputSchema = outputOf(role);
  const durable = isDurable(role);

  return (input, ctx) =>
    running.track(ctx, async () => {
      const payload = await validate(schema, input, name, 'input');
      const output: unknown = await handlerScope.run({ durable }, () => call([payload, ctx]));

      return validate(outputSchema, output, name, 'output');
    });
}

function isDurable(role: HandlerRole): boolean {
  if (role.kind === 'task') return role.durable;

  return role.kind === 'step' && role.contract.steps[role.step]!.durable === true;
}

function outputOf(role: HandlerRole) {
  if (role.kind === 'task') return role.contract.output;

  return role.kind === 'step' ? role.contract.steps[role.step]!.output : undefined;
}
