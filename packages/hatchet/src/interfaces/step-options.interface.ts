import type { StandardSchemaV1 } from '@bunavel/core/internal';
import type { CreateWorkflowDurableTaskOpts } from '@hatchet-dev/typescript-sdk/v1';

/** A step of a workflow: Hatchet's own options, the steps it comes after, and its output. */
export interface StepOptions<
  O extends StandardSchemaV1 | undefined = StandardSchemaV1 | undefined,
> extends Omit<CreateWorkflowDurableTaskOpts<any, any>, 'fn' | 'name' | 'parents' | 'batch'> {
  /** Steps that must succeed first. Their outputs are in `ctx.parentOutput(name)`. */
  readonly parents?: readonly string[];
  /** Schema of the output. Checked on the worker, and it types what `run()` resolves to. */
  readonly output?: O;
  /** A step that sleeps or waits for events, as `@HatchetDurableTask` does. */
  readonly durable?: boolean;
}
