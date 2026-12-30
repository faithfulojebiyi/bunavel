import type { StandardSchemaV1 } from '@bunavel/core/internal';
import type { TaskOptions } from './interfaces/task-options.interface';

/**
 * Declare a task apart from its handler, so whatever triggers it doesn't import the code that
 * runs it:
 *
 * ```ts
 * export const sendWelcome = defineTask({
 *   name: 'send-welcome',
 *   input: z.object({ userId: z.string() }),
 *   retries: 3,
 * });
 *
 * await inject(Hatchet).runNoWait(sendWelcome, { userId });
 * ```
 */
export function defineTask<
  I extends StandardSchemaV1 | undefined = undefined,
  O extends StandardSchemaV1 | undefined = undefined,
>(options: TaskOptions<I, O>): TaskOptions<I, O> {
  if (typeof options?.name !== 'string' || options.name.trim() === '')
    throw new TypeError('Hatchet task: `name` must be a non-empty string');

  if (options.steps)
    throw new TypeError(
      `Hatchet task "${options.name}" has \`steps\`: declare a workflow with defineWorkflow(), and handle it with @HatchetStep`,
    );

  return Object.freeze({ ...options });
}
