import type { StandardSchemaV1 } from '@bunavel/core/internal';
import type { Awaitable, HatchetContext, TaskPayload, TaskReturn } from '../hatchet.types';
import type { TaskOptions } from '../interfaces/task-options.interface';
import { defineTask } from '../define-task';
import { recordHandler } from './record-handler';

/**
 * Handle a Hatchet task with a provider method. `this` is the provider instance, so injected
 * services work as anywhere else. Takes a `defineTask()` contract, or its options in place.
 *
 * ```ts
 * @HatchetTask(sendWelcome)
 * async send({ userId }: TaskPayload<typeof sendWelcome>, ctx: HatchetContext) {
 *   await this.mail.welcome(userId);
 * }
 * ```
 *
 * Hatchet may run a task more than once: make its side effects safe to repeat.
 */
export function HatchetTask<
  I extends StandardSchemaV1 | undefined = undefined,
  O extends StandardSchemaV1 | undefined = undefined,
>(task: TaskOptions<I, O>) {
  type T = TaskOptions<I, O>;
  type Method<This> = (
    this: This,
    input: TaskPayload<T>,
    ctx: HatchetContext<any>,
  ) => Awaitable<TaskReturn<T>>;

  if (task?.evictionPolicy)
    throw new TypeError(`@HatchetTask('${task.name}'): evictionPolicy is for @HatchetDurableTask`);

  return <This>(_value: Method<This>, ctx: ClassMethodDecoratorContext<This, Method<This>>) =>
    recordHandler(
      '@HatchetTask',
      { kind: 'task', contract: defineTask(task), durable: false },
      ctx,
    );
}
