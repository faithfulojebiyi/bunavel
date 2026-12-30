import type { FailureOptions } from './failure-options.interface';
import type { TaskOptions } from './task-options.interface';
import type { WorkflowOptions } from './workflow-options.interface';

/** A provider method that handles a task, a step or a failure. */
export interface RegisteredHandler {
  /** `Class.method`. */
  readonly owner: string;
  readonly durable: boolean;
  /** @internal Check the input, run the method, check the output. */
  readonly run: (input: unknown, ctx: unknown) => Promise<unknown>;
}

export interface RegisteredFailureHandler extends RegisteredHandler {
  readonly options: FailureOptions;
}

/** A task this app handles. */
export interface RegisteredTask extends RegisteredHandler {
  readonly task: TaskOptions;
  readonly onFailure?: RegisteredFailureHandler;
}

/** A workflow this app handles. */
export interface RegisteredWorkflow {
  readonly workflow: WorkflowOptions;
  readonly steps: ReadonlyMap<string, RegisteredHandler>;
  readonly onFailure?: RegisteredFailureHandler;
}
