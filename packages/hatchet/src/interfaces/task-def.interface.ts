import type { FailureOptions } from './failure-options.interface';
import type { TaskOptions } from './task-options.interface';
import type { HatchetContract, WorkflowOptions } from './workflow-options.interface';

/** @internal What a method was decorated as. */
export type HandlerRole =
  | { kind: 'task'; contract: TaskOptions; durable: boolean }
  | { kind: 'step'; contract: WorkflowOptions; step: string }
  | { kind: 'failure'; contract: HatchetContract; options: FailureOptions };

/** @internal What a decorator records for a method. */
export interface TaskDef {
  key: string | symbol;
  role: HandlerRole;
  /** Metadata object of the class that declared it. */
  owner: object;
}
