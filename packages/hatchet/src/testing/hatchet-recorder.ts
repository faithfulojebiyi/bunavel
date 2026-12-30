import type { JsonObject, RunOpts } from '@hatchet-dev/typescript-sdk/v1';
import { HatchetRunFailedError } from '../errors';
import { Hatchet, type HatchetRun, type PushOptions } from '../hatchet.client';
import type { Awaitable, RunArgs, TaskInput, TaskAnswer, TaskResult } from '../hatchet.types';
import type { HatchetContract } from '../interfaces/workflow-options.interface';
import { validate } from '../utils/validate';

/** One trigger, as the app made it. */
export interface RecordedRun {
  task: string;
  input: unknown;
  options?: RunOpts;
  /** Set for `schedule()`. */
  at?: Date;
}

/** One `push()`. */
export interface RecordedEvent {
  key: string;
  payload: JsonObject;
  options?: PushOptions;
}

/**
 * Stands in for `Hatchet` in tests: records what is triggered, checks inputs, and connects to
 * nothing. `run()` resolves to what `answer()` set for the task, else `undefined`.
 *
 * ```ts
 * const hatchet = new HatchetRecorder();
 * const app = await Test.createTestingModule(AppModule)
 *   .overrideProvider(Hatchet).useValue(hatchet)
 *   .compile();
 * ```
 */
export class HatchetRecorder extends Hatchet {
  override readonly connects = false;
  readonly runs: RecordedRun[] = [];
  readonly events: RecordedEvent[] = [];
  readonly #answers = new Map<string, (input: any) => unknown>();

  constructor() {
    super({});
  }

  /** Not available: nothing is connected. */
  override get client(): never {
    throw new Error('HatchetRecorder has no SDK client');
  }

  /**
   * What a task's runs resolve to, checked against its `output` schema (a workflow's: the output
   * of each step by name). An answer that throws
   * fails the run.
   */
  answer<T extends HatchetContract>(
    task: T,
    answer: (input: TaskInput<T>) => Awaitable<TaskAnswer<T>>,
  ): this {
    this.#answers.set(task.name, answer);

    return this;
  }

  override async run<T extends HatchetContract>(
    task: T,
    ...[input, options]: RunArgs<T>
  ): Promise<TaskResult<T>> {
    await this.#record(task, input, options);

    return this.#result(task, input);
  }

  override async runNoWait<T extends HatchetContract>(
    task: T,
    ...[input, options]: RunArgs<T>
  ): Promise<HatchetRun<TaskResult<T>>> {
    const id = await this.#record(task, input, options);

    return { id, result: () => this.#result(task, input) };
  }

  override runMany<T extends HatchetContract>(
    task: T,
    runs: readonly { input: TaskInput<T>; opts?: RunOpts }[],
  ): Promise<TaskResult<T>[]> {
    return Promise.all(
      runs.map(async ({ input, opts }) => {
        await this.#record(task, input, opts);

        return this.#result(task, input);
      }),
    ) as Promise<TaskResult<T>[]>;
  }

  override async schedule<T extends HatchetContract>(
    task: T,
    at: Date,
    ...[input, options]: RunArgs<T>
  ): Promise<{ id: string }> {
    return { id: await this.#record(task, input, options, at) };
  }

  override async push(key: string, payload: JsonObject = {}, options?: PushOptions): Promise<void> {
    this.events.push({ key, payload, ...(options && { options }) });
  }

  async #record(
    task: HatchetContract,
    input: unknown,
    options?: RunOpts,
    at?: Date,
  ): Promise<string> {
    await validate(task.input, input, task.name, 'input');
    this.runs.push({
      task: task.name,
      input: input ?? {},
      ...(options && { options }),
      ...(at && { at }),
    });

    return `run_${this.runs.length}`;
  }

  async #result<R>(task: HatchetContract, input: unknown): Promise<R> {
    const answer = this.#answers.get(task.name);

    if (!answer) return undefined as R;

    try {
      return (await checkResult(task, await answer(input))) as R;
    } catch (error) {
      throw new HatchetRunFailedError(task.name, [
        error instanceof Error ? error.message : String(error),
      ]);
    }
  }
}

async function checkResult(contract: HatchetContract, result: unknown): Promise<unknown> {
  if (!contract.steps) return validate(contract.output, result, contract.name, 'output');

  const outputs = result as Record<string, unknown>;
  const checked: Record<string, unknown> = {};

  for (const [step, { output }] of Object.entries(contract.steps))
    checked[step] = await validate(output, outputs[step], `${contract.name}: ${step}`, 'output');

  return checked;
}
