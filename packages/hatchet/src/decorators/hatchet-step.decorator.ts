import type { StandardSchemaV1 } from '@bunavel/core/internal';
import type {
  Awaitable,
  HatchetContext,
  HatchetDurableContext,
  TaskPayload,
  TaskReturn,
} from '../hatchet.types';
import type { Steps, WorkflowOptions } from '../interfaces/workflow-options.interface';
import { recordHandler } from './record-handler';

/**
 * Handle one step of a workflow with a provider method. The steps of a workflow can be in
 * different classes; the app needs a handler for each.
 *
 * ```ts
 * @HatchetStep(importFile, 'load')
 * async load({ fileId }: TaskPayload<typeof importFile>, ctx: HatchetContext) {
 *   const { rows } = await ctx.parentOutput<{ rows: number }>('clean');
 * }
 * ```
 */
export function HatchetStep<
  I extends StandardSchemaV1 | undefined,
  S extends Steps,
  K extends keyof S & string,
>(workflow: WorkflowOptions<I, S>, step: K) {
  type Method<This> = (
    this: This,
    input: TaskPayload<WorkflowOptions<I, S>>,
    ctx: S[K] extends { readonly durable: true } ? HatchetDurableContext<any> : HatchetContext<any>,
  ) => Awaitable<TaskReturn<S[K]>>;

  if (!Object.hasOwn(workflow.steps, step))
    throw new TypeError(`@HatchetStep('${workflow.name}'): "${step}" isn't one of its steps`);

  return <This>(_value: Method<This>, ctx: ClassMethodDecoratorContext<This, Method<This>>) =>
    recordHandler('@HatchetStep', { kind: 'step', contract: workflow, step }, ctx);
}
