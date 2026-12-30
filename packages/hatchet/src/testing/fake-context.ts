export interface FakeContextOptions {
  /** What `ctx.waitForEvent(key)` resolves to, by event key. */
  events?: Record<string, unknown>;
  /** `ctx.retryCount()`: 0 on the first attempt. */
  retryCount?: number;
  additionalMetadata?: Record<string, string>;
  /** What `ctx.parentOutput(step)` resolves to, by step. */
  parents?: Record<string, unknown>;
  /** What `ctx.errors()` returns in a failure handler: messages by step. */
  errors?: Record<string, string>;
  /** Called with each wait a durable task makes, in order. */
  onWait?: (wait: { kind: 'sleep' | 'event'; value: unknown }) => void;
}

/**
 * The parts of the SDK's context a handler commonly uses. Anything else throws, naming itself,
 * rather than returning an undefined that a test could pass on.
 */
export function fakeContext(
  { workflow, task = workflow, durable }: { workflow: string; task?: string; durable: boolean },
  input: unknown,
  options: FakeContextOptions,
): object {
  const controller = new AbortController();

  const log = async () => {};

  const base: Record<string, unknown> = {
    input,
    abortController: controller,
    controller,
    cancelled: false,
    logger: { info: log, debug: log, warn: log, error: log, util: log },
    log,
    putStream: log,
    refreshTimeout: log,
    releaseSlot: log,
    rethrowIfCancelled() {},
    retryCount: () => options.retryCount ?? 0,
    taskName: () => task,
    workflowName: () => workflow,
    errors: () => options.errors ?? {},
    parentOutput: async (parent: string | { name: string }) => {
      const name = typeof parent === 'string' ? parent : parent.name;

      if (!Object.hasOwn(options.parents ?? {}, name))
        throw new Error(`ctx.parentOutput: no output for "${name}" in \`parents\``);

      return options.parents![name];
    },
    workflowRunId: () => 'run_test',
    taskRunExternalId: () => 'task_run_test',
    additionalMetadata: () => options.additionalMetadata ?? {},
  };

  if (durable)
    Object.assign(base, {
      sleepFor: async (value: unknown) => {
        options.onWait?.({ kind: 'sleep', value });

        return { durationMs: 0 };
      },
      sleepUntil: async (value: Date) => {
        options.onWait?.({ kind: 'sleep', value });

        return { durationMs: 0 };
      },
      now: async () => new Date(),
      waitForEvent: async (key: string) => {
        options.onWait?.({ kind: 'event', value: key });

        if (!Object.hasOwn(options.events ?? {}, key))
          throw new Error(`ctx.waitForEvent: no event "${key}" in \`events\``);

        return options.events![key];
      },
    });

  return new Proxy(base, {
    get(target, key, receiver) {
      // `then`: a context returned from an async function is checked for it.
      if (typeof key === 'symbol' || key === 'then' || key in target)
        return Reflect.get(target, key, receiver);

      throw new Error(
        `ctx.${key} isn't available in this ${durable ? 'durable ' : ''}task's test context`,
      );
    },
  });
}
