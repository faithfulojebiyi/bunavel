import type { StandardSchemaV1 } from '@bunavel/core/internal';
import type { CreateWorkflowOpts } from '@hatchet-dev/typescript-sdk/v1';
import type { StepOptions } from './step-options.interface';
import type { TaskOptions } from './task-options.interface';

export type Steps = Readonly<Record<string, StepOptions>>;

/**
 * A workflow's contract: its name, input and steps, and Hatchet's own options (`concurrency`,
 * `idempotency`, `onEvents`, `onCrons`, `taskDefaults`...).
 */
export interface WorkflowOptions<
  I extends StandardSchemaV1 | undefined = StandardSchemaV1 | undefined,
  S extends Steps = Steps,
> extends Omit<CreateWorkflowOpts, 'name' | 'inputValidator'> {
  /** Unique in the Hatchet tenant (within `namespace`), whatever its case. */
  readonly name: string;
  /** Schema of the input, which every step gets. Checked as a task's is. */
  readonly input?: I;
  /** The steps by name. Those without `parents` start together. */
  readonly steps: S;
}

/** What `defineTask()` or `defineWorkflow()` returns: anything that can be triggered. */
export type HatchetContract = TaskOptions | WorkflowOptions;
