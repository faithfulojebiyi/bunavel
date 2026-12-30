import { HatchetRegistry } from '../hatchet.registry';
import type { TaskInput, TaskResult } from '../hatchet.types';
import type { TaskOptions } from '../interfaces/task-options.interface';
import type {
  HatchetContract,
  Steps,
  WorkflowOptions,
} from '../interfaces/workflow-options.interface';
import type { HandledContracts } from '../utils/group-handlers';
import { fakeContext, type FakeContextOptions } from './fake-context';
import type { HatchetTestApp } from './interfaces/hatchet-test-app.interface';

/**
 * Run a task's handler in process, without Hatchet: the input is parsed and the output checked
 * as the worker does, sleeps return at once, and events come from `events`. Resolves to what
 * the handler returned, or rejects with what it threw. Retries aren't run: pass `retryCount` to
 * test code that depends on it.
 *
 * ```ts
 * expect(await runHatchetTask(app, sendWelcome, { userId: 'u_1' })).toEqual({ sent: true });
 * ```
 */
export async function runHatchetTask<T extends TaskOptions>(
  app: HatchetTestApp,
  task: T,
  input: TaskInput<T>,
  options: FakeContextOptions = {},
): Promise<TaskResult<T>> {
  const handled = handledBy(app);
  const { run, durable } = handled.tasks.get(task.name.toLowerCase()) ?? notHandled(task, handled);
  const ctx = fakeContext({ workflow: task.name, durable }, input, options);

  return (await run(input, ctx)) as TaskResult<T>;
}

/**
 * Run the handler of one step of a workflow, as `runHatchetTask()` does for a task. The outputs
 * of the steps before it come from `parents`.
 *
 * ```ts
 * await runHatchetStep(app, importFile, 'load', { fileId }, { parents: { clean: { rows: 3 } } });
 * ```
 */
export async function runHatchetStep<
  T extends WorkflowOptions<any, Steps>,
  K extends keyof T['steps'] & string,
>(
  app: HatchetTestApp,
  workflow: T,
  step: K,
  input: TaskInput<T>,
  options: FakeContextOptions = {},
): Promise<TaskResult<T>[K & keyof TaskResult<T>]> {
  const handled = handledBy(app);
  const { steps } =
    handled.workflows.get(workflow.name.toLowerCase()) ?? notHandled(workflow, handled);
  const handler = steps.get(step);

  if (!handler)
    throw new Error(`No handler for step "${step}" of the Hatchet workflow "${workflow.name}"`);

  const names = { workflow: workflow.name, task: step, durable: handler.durable };

  return (await handler.run(input, fakeContext(names, input, options))) as never;
}

/** Run the `@HatchetOnFailure` handler of a task or workflow; `errors` is what `ctx.errors()` has. */
export async function runHatchetOnFailure<T extends HatchetContract>(
  app: HatchetTestApp,
  contract: T,
  input: TaskInput<T>,
  options: FakeContextOptions = {},
): Promise<unknown> {
  const onFailure = handledBy(app).failures.get(contract.name.toLowerCase());

  if (!onFailure) throw new Error(`"${contract.name}" has no @HatchetOnFailure handler`);

  const names = { workflow: contract.name, task: 'on-failure', durable: false };

  return onFailure.run(input, fakeContext(names, input, options));
}

const handledBy = (app: HatchetTestApp) => app.get(HatchetRegistry).collect();

function notHandled({ name }: HatchetContract, { tasks, workflows }: HandledContracts): never {
  const names = [
    ...[...tasks.values()].map((t) => t.task.name),
    ...[...workflows.values()].map((w) => w.workflow.name),
  ];

  throw new Error(
    `No handler for Hatchet task "${name}". The app has: ${names.join(', ') || 'none'}`,
  );
}
