import type { Worker } from '@hatchet-dev/typescript-sdk/v1';
import {
  ABORT_GRACE_MS,
  DEFAULT_SHUTDOWN_TIMEOUT_MS,
  MAX_TIMER_MS,
  RETRY_MAX_MS,
  RETRY_MIN_MS,
} from '../hatchet.constants';
import type { HatchetWorkerState } from '../hatchet.types';
import type { HatchetLogger } from '../interfaces/hatchet-logger.interface';
import type { WorkerConnection } from './create-worker';

export interface WorkerSupervisorOptions {
  create: () => Promise<WorkerConnection>;
  logger: HatchetLogger;
  /** Tell the running handlers to stop. */
  abortRunning?: () => void;
  shutdownTimeout?: number;
}

/**
 * Keeps a worker registered. The SDK's worker fails for good when Hatchet is unreachable as it
 * starts, and when a dropped stream doesn't come back after about 20 attempts; this creates a
 * new one, waiting longer after each failure in a row.
 */
export class WorkerSupervisor {
  readonly #options: WorkerSupervisorOptions;
  readonly #shutdownTimeout: number;
  readonly #ready = Promise.withResolvers<void>();
  readonly #firstAttempt = Promise.withResolvers<void>();
  readonly #closing = new AbortController();
  /** Workers being stopped, each until its running tasks are done. */
  readonly #stopping = new Map<WorkerConnection, Promise<void>>();
  #state: Exclude<HatchetWorkerState, 'DISABLED'> = 'CONNECTING';
  #current: WorkerConnection | undefined;
  #closed: Promise<void> | undefined;

  constructor(options: WorkerSupervisorOptions) {
    const { shutdownTimeout = DEFAULT_SHUTDOWN_TIMEOUT_MS } = options;

    if (typeof shutdownTimeout !== 'number' || !(shutdownTimeout >= 0))
      throw new TypeError(
        `HatchetModule: worker.shutdownTimeout must be a number >= 0, got ${String(shutdownTimeout)}`,
      );

    this.#options = options;
    this.#shutdownTimeout = shutdownTimeout;
    // Reported through the logger too: never an unhandled rejection.
    this.#ready.promise.catch(() => {});
    this.#firstAttempt.promise.catch(() => {});
  }

  get state(): HatchetWorkerState {
    return this.#state;
  }

  /** The SDK's worker, while one is registered. */
  get worker(): Worker | undefined {
    return this.#state === 'ACTIVE' ? this.#current?.worker : undefined;
  }

  /** Resolves once a worker is registered; rejects if the app closes first. */
  get ready(): Promise<void> {
    return this.#ready.promise;
  }

  /** How the first attempt to register went. */
  get firstAttempt(): Promise<void> {
    return this.#firstAttempt.promise;
  }

  start(): void {
    void this.#supervise();
  }

  /**
   * Stop taking tasks and wait for the running ones, up to `shutdownTimeout`; then abort them. Durable tasks that
   * are waiting are handed back to Hatchet, which resumes them on another worker.
   */
  close(): Promise<void> {
    return (this.#closed ??= this.#close());
  }

  async #supervise(): Promise<void> {
    const { logger } = this.#options;
    let failures = 0;

    while (!this.#closing.signal.aborted) {
      try {
        const { stopped } = await this.#connect();

        // Closed while it was connecting: close() has stopped it.
        if (this.#closing.signal.aborted) return;

        const since = Date.now();

        this.#state = 'ACTIVE';
        this.#ready.resolve();
        this.#firstAttempt.resolve();
        await stopped.finally(() => {
          // One that fails at once still waits longer each time.
          if (Date.now() - since > RETRY_MAX_MS) failures = 0;
        });

        if (this.#closing.signal.aborted) return;

        throw new Error('the worker stopped');
      } catch (error) {
        if (this.#closing.signal.aborted) return;

        this.#firstAttempt.reject(error);

        if (this.#state === 'ACTIVE') this.#state = 'RECONNECTING';

        this.#retire();
        const delay = Math.min(RETRY_MIN_MS * 2 ** failures++, RETRY_MAX_MS);

        logger.error(`Hatchet worker: not connected, trying again in ${delay / 1000}s`, error);
        await this.#sleep(delay);
      }
    }
  }

  /** Resolves once the worker is registered; `stopped` settles when it ends. */
  async #connect(): Promise<{ stopped: Promise<void> }> {
    const connection = await this.#options.create();
    const { worker } = connection;

    this.#current = connection;

    // Closed while it was registering its tasks: close() had no worker to stop.
    if (this.#closing.signal.aborted) {
      this.#retire();

      throw new Error('closed');
    }

    const run = worker.start();
    const ended = run.then(() => {
      throw new Error('the worker stopped before it was ready');
    });

    ended.catch(() => {});

    // Short waits, as the SDK's can't be cancelled and would hold up a closing process.
    const registered = async () => {
      for (;;) {
        const ready = await worker.waitUntilReady(1_000).then(
          () => true,
          () => false,
        );

        if (ready || this.#closing.signal.aborted || this.#current !== connection) return;
      }
    };

    await Promise.race([registered(), ended]);

    // Wrapped, so that awaiting this function doesn't await the worker's whole life.
    return { stopped: run };
  }

  /** Stop the current worker in the background; its running tasks get to finish. */
  #retire(): void {
    const connection = this.#current;

    if (!connection) return;

    this.#current = undefined;
    const stop = connection.worker
      .stop()
      .catch((error: unknown) =>
        this.#options.logger.warn('Hatchet worker: error while stopping', error),
      )
      .finally(() => {
        this.#stopping.delete(connection);
        connection.dispose();
      });

    this.#stopping.set(connection, stop);
  }

  async #close(): Promise<void> {
    this.#closing.abort();
    this.#state = 'CLOSED';
    this.#ready.reject(new Error('The app closed before the Hatchet worker was ready'));
    this.#firstAttempt.reject(new Error('The app closed before the Hatchet worker was ready'));
    this.#retire();

    if (this.#stopping.size === 0) return;

    if (await this.#stoppedWithin(this.#shutdownTimeout)) return;

    this.#options.logger.warn(
      `Hatchet worker: tasks still running after ${this.#shutdownTimeout} ms; aborting them`,
    );
    this.#options.abortRunning?.();
    // stop() ends the heartbeat only after the last task. End it now, so Hatchet reassigns them.
    const left = [...this.#stopping.keys()].map(async ({ worker, dispose }) => {
      const internal = worker._internal as
        { listener?: { unregister(): Promise<unknown> } } | undefined;

      try {
        await internal?.listener?.unregister();
      } catch {
        // Hatchet is away: it notices the missing heartbeats by itself.
      }

      dispose();
    });

    // Let the aborted handlers clean up while the app's other services are still there.
    await this.#stoppedWithin(Math.min(this.#shutdownTimeout, ABORT_GRACE_MS));
    await Promise.all(left);
  }

  /** Whether every worker has stopped, its tasks done, before `ms` have passed. */
  async #stoppedWithin(ms: number): Promise<boolean> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<false>((resolve) => {
      if (ms <= MAX_TIMER_MS) timer = setTimeout(() => resolve(false), ms);
    });

    return Promise.race([Promise.all(this.#stopping.values()).then(() => true), timedOut]).finally(
      () => clearTimeout(timer),
    );
  }

  #sleep(ms: number): Promise<void> {
    const { signal } = this.#closing;

    return new Promise((resolve) => {
      if (signal.aborted) return resolve();

      const done = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', done);
        resolve();
      };

      const timer = setTimeout(done, ms);

      signal.addEventListener('abort', done, { once: true });
    });
  }
}
