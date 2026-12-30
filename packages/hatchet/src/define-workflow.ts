import type { StandardSchemaV1 } from '@bunavel/core/internal';
import type { Steps, WorkflowOptions } from './interfaces/workflow-options.interface';

/**
 * Declare a workflow: steps that run in order or side by side, each retried on its own. Each
 * step is handled by a provider method with `@HatchetStep`:
 *
 * ```ts
 * export const importFile = defineWorkflow({
 *   name: 'import-file',
 *   input: z.object({ fileId: z.string() }),
 *   steps: {
 *     clean: { retries: 3 },
 *     load: { parents: ['clean'], retries: 3 },
 *   },
 * });
 *
 * await inject(Hatchet).runNoWait(importFile, { fileId });
 * ```
 */
export function defineWorkflow<
  const S extends Steps,
  I extends StandardSchemaV1 | undefined = undefined,
>(options: WorkflowOptions<I, S>): WorkflowOptions<I, S> {
  if (typeof options?.name !== 'string' || options.name.trim() === '')
    throw new TypeError('Hatchet workflow: `name` must be a non-empty string');

  checkSteps(options.name, options.steps);

  return Object.freeze({ ...options });
}

/** Hatchet would refuse these too, but only as the worker registers. */
function checkSteps(workflow: string, steps: Steps): void {
  const names = Object.keys(steps ?? {});
  const fail = (reason: string) => new TypeError(`Hatchet workflow "${workflow}": ${reason}`);

  if (names.length === 0) throw fail('`steps` must have at least one step');

  // Hatchet lowercases them.
  if (new Set(names.map((name) => name.toLowerCase())).size < names.length)
    throw fail('step names must be unique, whatever their case');

  const done = new Set<string>();
  let left = names;

  for (const name of names)
    for (const parent of steps[name]!.parents ?? [])
      if (!Object.hasOwn(steps, parent))
        throw fail(`step "${name}" comes after "${parent}", which isn't one of its steps`);

  // Take the steps whose parents are done, until none is left.
  while (left.length > 0) {
    const next = left.filter((name) => !(steps[name]!.parents ?? []).every((p) => done.has(p)));

    if (next.length === left.length)
      throw fail(`steps wait for each other: ${left.map((name) => `"${name}"`).join(', ')}`);

    for (const name of left) if (!next.includes(name)) done.add(name);

    left = next;
  }
}
