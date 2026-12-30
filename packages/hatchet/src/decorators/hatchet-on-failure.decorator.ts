import type { Awaitable, HatchetContext, TaskPayload } from '../hatchet.types';
import type { FailureOptions } from '../interfaces/failure-options.interface';
import type { HatchetContract } from '../interfaces/workflow-options.interface';
import { recordHandler } from './record-handler';

/**
 * Run a method when a task, or any step of a workflow, has failed for good: after its last
 * retry. `ctx.errors()` has the messages by step. Hatchet doesn't call it for a cancelled run.
 *
 * ```ts
 * @HatchetOnFailure(importFile, { retries: 10 })
 * async giveUp({ fileId }: TaskPayload<typeof importFile>, ctx: HatchetContext) {
 *   await this.files.markFailed(fileId, ctx.errors());
 * }
 * ```
 */
export function HatchetOnFailure<T extends HatchetContract>(
  contract: T,
  options: FailureOptions = {},
) {
  type Method<This> = (
    this: This,
    input: TaskPayload<T>,
    ctx: HatchetContext<any>,
  ) => Awaitable<unknown>;

  return <This>(_value: Method<This>, ctx: ClassMethodDecoratorContext<This, Method<This>>) =>
    recordHandler('@HatchetOnFailure', { kind: 'failure', contract, options }, ctx);
}
