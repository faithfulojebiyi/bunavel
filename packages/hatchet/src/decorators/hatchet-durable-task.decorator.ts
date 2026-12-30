import type { StandardSchemaV1 } from '@bunavel/core/internal';
import type { Awaitable, HatchetDurableContext, TaskPayload, TaskReturn } from '../hatchet.types';
import type { TaskOptions } from '../interfaces/task-options.interface';
import { defineTask } from '../define-task';
import { recordHandler } from './record-handler';

/**
 * Handle a durable Hatchet task: one that sleeps or waits for events for as long as it takes,
 * and survives a restart. Hatchet runs the method again from the top to resume it, so only wait
 * (`ctx.sleepFor()`, `ctx.waitForEvent()`) and run other tasks in it; put side effects in those.
 *
 * ```ts
 * @HatchetDurableTask(onboard)
 * async onboard({ userId }: TaskPayload<typeof onboard>, ctx: HatchetDurableContext) {
 *   await this.hatchet.run(sendWelcome, { userId });
 *   await ctx.sleepFor('24h');
 *   await this.hatchet.run(sendTips, { userId });
 * }
 * ```
 */
export function HatchetDurableTask<
  I extends StandardSchemaV1 | undefined = undefined,
  O extends StandardSchemaV1 | undefined = undefined,
>(task: TaskOptions<I, O>) {
  type T = TaskOptions<I, O>;
  type Method<This> = (
    this: This,
    input: TaskPayload<T>,
    ctx: HatchetDurableContext<any>,
  ) => Awaitable<TaskReturn<T>>;

  return <This>(_value: Method<This>, ctx: ClassMethodDecoratorContext<This, Method<This>>) =>
    recordHandler(
      '@HatchetDurableTask',
      { kind: 'task', contract: defineTask(task), durable: true },
      ctx,
    );
}
