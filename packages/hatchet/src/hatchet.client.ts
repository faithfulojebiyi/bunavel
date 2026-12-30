import type {
  JsonObject,
  RunManyOpt,
  RunOpts,
  TaskWorkflowDeclaration,
} from '@hatchet-dev/typescript-sdk/v1';
import { inject } from '@bunavel/core';
import { HATCHET_OPTIONS } from './hatchet.constants';
import type { RunArgs, TaskInput, TaskResult } from './hatchet.types';
import type { HatchetModuleOptions } from './interfaces/hatchet-module-options.interface';
import type { HatchetContract } from './interfaces/workflow-options.interface';
import { closeClient } from './utils/close-client';
import { createSdkClient } from './utils/create-sdk-client';
import type { SdkHatchet } from './utils/peers';
import { handlerScope } from './utils/handler-scope';
import { runError } from './utils/run-error';
import { sdkOptions } from './utils/sdk-options';
import { validate } from './utils/validate';

type SdkTask = TaskWorkflowDeclaration<any, any>;
export type PushOptions = Parameters<SdkHatchet['events']['push']>[2];

/** A triggered run: its id, and its result when awaited. */
export interface HatchetRun<R> {
  readonly id: string;
  /** Wait for the run. Rejects with a HatchetRunFailedError if it fails. */
  result(): Promise<R>;
}

/**
 * Triggers tasks and events (`inject(Hatchet)`). Inputs are checked against the task's schema
 * before anything is sent. Inside a task's handler, runs become children of that task's run.
 */
export class Hatchet {
  /** @internal False for one that stands in for Hatchet in tests: no worker starts either. */
  readonly connects: boolean = true;
  readonly #options: HatchetModuleOptions;
  readonly #tasks = new WeakMap<HatchetContract, SdkTask>();
  readonly #waiting = new Set<(error: Error) => void>();
  #client: SdkHatchet | undefined;

  constructor(options: HatchetModuleOptions = inject(HATCHET_OPTIONS)) {
    this.#options = options;
  }

  /**
   * The SDK's client, for everything else it does (`runs`, `crons`, `scheduled`, `metrics`...).
   * Created on first use, at bootstrap at the latest; throws without a token.
   */
  get client(): SdkHatchet {
    return (this.#client ??= createSdkClient(this.#options));
  }

  /** The SDK's own handle of a task or workflow, for its other methods (`cron()`, `delay()`, `metrics()`...). */
  task(task: HatchetContract): SdkTask {
    let handle = this.#tasks.get(task);

    if (!handle) {
      const options = sdkOptions(task, this.client.config.namespace) as never;

      handle = (task.steps
        ? this.client.workflow(options)
        : this.client.task(options)) as unknown as SdkTask;
      this.#tasks.set(task, handle);
    }

    return handle;
  }

  /** Trigger a task and wait for its result; for a workflow, its steps' outputs by name. */
  async run<T extends HatchetContract>(
    task: T,
    ...[input, options]: RunArgs<T>
  ): Promise<TaskResult<T>> {
    const checked = this.#check(task, input);

    if (checked) await checked;

    return this.#wait(task, this.task(task).run(this.#send(input), options));
  }

  /** Trigger a task without waiting for it: resolves once Hatchet has stored the run. */
  async runNoWait<T extends HatchetContract>(
    task: T,
    ...[input, options]: RunArgs<T>
  ): Promise<HatchetRun<TaskResult<T>>> {
    const checked = this.#check(task, input);

    if (checked) await checked;

    const ref = await this.task(task).runNoWait(this.#send(input), options);

    return { id: await ref.getWorkflowRunId(), result: () => this.#wait(task, ref.output) };
  }

  /** Trigger one run per entry in a single call and wait for all: results in the same order. */
  async runMany<T extends HatchetContract>(
    task: T,
    runs: readonly { input: TaskInput<T>; opts?: RunOpts }[],
  ): Promise<TaskResult<T>[]> {
    const checked = runs.map((run) => this.#check(task, run.input)).filter(Boolean);

    if (checked.length > 0) await Promise.all(checked);

    return this.#wait(task, this.task(task).runMany(runs as unknown as RunManyOpt<any>[]));
  }

  /** Trigger a task at a later time. */
  async schedule<T extends HatchetContract>(
    task: T,
    at: Date,
    ...[input, options]: RunArgs<T>
  ): Promise<{ id: string }> {
    const checked = this.#check(task, input);

    if (checked) await checked;

    const scheduled = await this.task(task).schedule(at, this.#send(input), options);

    return { id: scheduled.metadata.id };
  }

  /**
   * Push an event: it triggers the tasks that list its key in `onEvents`, and resumes durable
   * tasks waiting for it. An event no registered task listens to triggers nothing, then or later.
   */
  async push(key: string, payload: JsonObject = {}, options?: PushOptions): Promise<void> {
    await this.client.events.push(key, payload, options);
  }

  /** @internal Close what the SDK keeps open, and reject what still waits for a result. */
  onApplicationShutdown(): void {
    for (const reject of this.#waiting)
      reject(new Error('The app closed while waiting for a Hatchet run'));

    this.#waiting.clear();

    if (this.#client) closeClient(this.#client);
  }

  /** Throws, or rejects for an async schema, if `input` doesn't match. */
  #check(task: HatchetContract, input: unknown): Promise<unknown> | undefined {
    const result = validate(task.input, input, task.name, 'input');

    return task.input && result instanceof Promise ? result : undefined;
  }

  /** The input goes out as given; the worker parses it. */
  #send(input: unknown): any {
    return input ?? {};
  }

  #wait<R>(task: HatchetContract, run: Promise<unknown>): Promise<R> {
    const inDurableTask = handlerScope.getStore()?.durable;

    return new Promise<R>((resolve, reject) => {
      this.#waiting.add(reject);

      run
        .then(
          (value) => resolve(outputs(task, value) as R),
          (error: unknown) => reject(runError(task.name, error, inDurableTask)),
        )
        .finally(() => this.#waiting.delete(reject));
    });
  }
}

/** A workflow's result without what Hatchet adds to it, such as its skipped failure handler. */
function outputs(contract: HatchetContract, result: unknown): unknown {
  if (!contract.steps) return result;

  if (Array.isArray(result)) return result.map((one) => outputs(contract, one));

  return Object.fromEntries(
    Object.keys(contract.steps).map((step) => [step, (result as Record<string, unknown>)?.[step]]),
  );
}
