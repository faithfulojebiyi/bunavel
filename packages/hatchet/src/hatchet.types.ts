import type { StandardSchemaV1 } from '@bunavel/core/internal';
import type { Context, DurableContext, JsonObject, RunOpts } from '@hatchet-dev/typescript-sdk/v1';
import type { StepOptions } from './interfaces/step-options.interface';
import type { TaskOptions } from './interfaces/task-options.interface';
import type { HatchetContract, WorkflowOptions } from './interfaces/workflow-options.interface';

export type Awaitable<T> = T | Promise<T>;

/** What a caller passes as `T`'s input. */
export type TaskInput<T extends HatchetContract> =
  NonNullable<T['input']> extends infer S
    ? [S] extends [never]
      ? JsonObject
      : S extends StandardSchemaV1
        ? StandardSchemaV1.InferInput<S>
        : JsonObject
    : never;

/** The input `T`'s handler gets: parsed by its schema. */
export type TaskPayload<T extends HatchetContract> =
  NonNullable<T['input']> extends infer S
    ? [S] extends [never]
      ? JsonObject
      : S extends StandardSchemaV1
        ? StandardSchemaV1.InferOutput<S>
        : JsonObject
    : never;

/**
 * What `run()` resolves to: a task's output, or each step's by name for a workflow. `unknown`
 * where there is no `output` schema.
 */
export type TaskResult<T extends HatchetContract> =
  T extends WorkflowOptions<any, infer S>
    ? { [K in keyof S]: OutputOf<S[K]> }
    : T extends TaskOptions
      ? OutputOf<T>
      : never;

type OutputOf<T extends TaskOptions | StepOptions> =
  NonNullable<T['output']> extends infer S
    ? [S] extends [never]
      ? unknown
      : S extends StandardSchemaV1
        ? StandardSchemaV1.InferOutput<S>
        : unknown
    : never;

/** What the handler of a task or a step returns. */
export type TaskReturn<T extends TaskOptions | StepOptions> =
  NonNullable<T['output']> extends infer S
    ? [S] extends [never]
      ? unknown
      : S extends StandardSchemaV1
        ? StandardSchemaV1.InferInput<S>
        : unknown
    : never;

/** What stands in for `T`'s result in a test: its output, or each step's by name. */
export type TaskAnswer<T extends HatchetContract> =
  T extends WorkflowOptions<any, infer S>
    ? { [K in keyof S]: TaskReturn<S[K]> }
    : T extends TaskOptions
      ? TaskReturn<T>
      : never;

/** `(input, options?)`, with `input` optional for a task that declares no schema. */
export type RunArgs<T extends HatchetContract> = [NonNullable<T['input']>] extends [never]
  ? [input?: JsonObject, options?: RunOpts]
  : [input: TaskInput<T>, options?: RunOpts];

/** The context of a `@HatchetTask` handler. */
export type HatchetContext<T extends HatchetContract = HatchetContract> = Context<TaskPayload<T>>;

/** The context of a `@HatchetDurableTask` handler: `sleepFor`, `waitForEvent`... */
export type HatchetDurableContext<T extends HatchetContract = HatchetContract> = DurableContext<
  TaskPayload<T>
>;

/**
 * The worker's state. `ACTIVE`: registered with Hatchet. The SDK reconnects a dropped stream by
 * itself for a while; only once it gives up is this `RECONNECTING`. `DISABLED`: this app runs none.
 */
export type HatchetWorkerState = 'DISABLED' | 'CONNECTING' | 'ACTIVE' | 'RECONNECTING' | 'CLOSED';
