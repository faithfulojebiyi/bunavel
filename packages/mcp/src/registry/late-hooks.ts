import type { McpStep } from '../execution/compile-primitive';
import type { McpExecutionContext } from '../execution/mcp-execution-context';

/**
 * The lifecycle hooks of enhancers first built after boot (for a primitive McpRegistry got
 * then). Every instance waits here until its hooks succeed: a later registration runs them
 * again for one that failed, and each primitive registered meanwhile waits for all of them.
 */
export class LateHooks {
  private readonly unhooked = new Set<unknown>();
  private running: Promise<void> = Promise.resolve();

  constructor(
    private readonly instantiated: () => readonly unknown[],
    private readonly hook: (instances: Set<unknown>) => Promise<void>,
  ) {}

  /**
   * Runs `compile`, keeping what it built for hooks even when it throws. Returns what the
   * primitive's calls wait for, or undefined when nothing is waiting to be hooked.
   */
  track(compile: () => void): Promise<void> | undefined {
    const before = this.instantiated().length;

    try {
      compile();
    } finally {
      for (const instance of this.instantiated().slice(before)) this.unhooked.add(instance);
    }

    // Kept until their hooks succeed, so a registration meanwhile waits for them too.
    if (this.unhooked.size === 0) return undefined;

    // After the runs before it; the container skips instances whose hooks already ran.
    const run = this.running
      .catch(() => {})
      .then(async () => {
        const pending = new Set(this.unhooked);

        await this.hook(pending);

        for (const instance of pending) this.unhooked.delete(instance);
      });

    this.running = run;

    return run;
  }
}

/** `step`, run once `ready` settled (or failing with the call's abort reason first). */
export function after(ready: Promise<void>, step: McpStep): McpStep {
  let done = false;

  // Once the hooks ran, calls go straight through.
  ready.then(
    () => (done = true),
    () => {},
  );

  return async (ctx: McpExecutionContext) => {
    if (!done) await settledUnlessAborted(ready, ctx.signal);

    return step(ctx);
  };
}

function settledUnlessAborted(ready: Promise<void>, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(signal.reason);

  const { promise, resolve, reject } = Promise.withResolvers<void>();
  const abort = () => reject(signal.reason);

  signal.addEventListener('abort', abort, { once: true });
  ready.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));

  return promise;
}
