import { appLogger, currentModuleRef, instrumentationOf } from '@bunavel/core/internal';
import type { JobLifecycle } from './interfaces/job-lifecycle.interface';
import type { ScheduleLogger } from './interfaces/schedule-logger.interface';
import { ADD_DECLARED_TIMEOUT, MAX_TIMER_MS, consoleLogger } from './schedule.constants';
import { ScheduledJob } from './scheduled-job';

/** Injectable registry of every scheduled job (decorated or added at runtime). */
export class SchedulerRegistry {
  private readonly jobs = new Map<string, ScheduledJob>();
  logger: ScheduleLogger = appLogger('bunavel:schedule', consoleLogger);
  private readonly instrumentation = instrumentationOf(currentModuleRef());
  /** Max ms to wait for running jobs on shutdown. */
  shutdownTimeout = 10_000;
  /** Set when the scheduler's shutdown step begins: no job of this registry starts after that. */
  private closed = false;
  private readonly lifecycle: JobLifecycle = {
    starting: (job) => this.starting(job),
  };
  private readonly oneOff: JobLifecycle = {
    starting: (job) => {
      if (this.starting(job)) return true;

      // A one-off that will never run doesn't hold its name, unless its callback is still running
      // (it stays registered until that settles, and finished() then removes it).
      if (this.jobs.get(job.name) === job && !job.running) this.jobs.delete(job.name);

      return false;
    },
    finished: (job, fired) => {
      // Once fired; or, on a closed registry, once it can never fire (run by hand, start() refused).
      if (!fired && !(this.closed && !job.active)) return;

      if (this.jobs.get(job.name) === job) this.jobs.delete(job.name);
    },
  };

  list(): ScheduledJob[] {
    return [...this.jobs.values()];
  }

  has(name: string): boolean {
    return this.jobs.has(name);
  }

  get(name: string): ScheduledJob {
    const job = this.jobs.get(name);

    if (!job) throw new Error(`No scheduled job named "${name}"`);

    return job;
  }

  addCron(
    name: string,
    expression: string,
    fn: () => unknown,
    options: { timeZone?: string } = {},
  ): ScheduledJob {
    return this.add(
      new ScheduledJob(
        name,
        'cron',
        expression,
        fn,
        this.logger,
        options.timeZone,
        this.instrumentation,
        this.lifecycle,
      ),
    );
  }

  addInterval(name: string, ms: number, fn: () => unknown): ScheduledJob {
    return this.add(
      new ScheduledJob(
        name,
        'interval',
        ms,
        fn,
        this.logger,
        undefined,
        this.instrumentation,
        this.lifecycle,
      ),
    );
  }

  addTimeout(name: string, ms: number, fn: () => unknown): ScheduledJob {
    return this.add(
      new ScheduledJob(
        name,
        'timeout',
        ms,
        fn,
        this.logger,
        undefined,
        this.instrumentation,
        this.oneOff,
      ),
    );
  }

  /** For a `@Timeout()` job: it stays registered after it runs. Keyed by a symbol apps can't import. */
  [ADD_DECLARED_TIMEOUT](name: string, ms: number, fn: () => unknown): ScheduledJob {
    return this.add(
      new ScheduledJob(
        name,
        'timeout',
        ms,
        fn,
        this.logger,
        undefined,
        this.instrumentation,
        this.lifecycle,
      ),
    );
  }

  /** Stop and remove a job. */
  delete(name: string): boolean {
    this.jobs.get(name)?.stop();

    return this.jobs.delete(name);
  }

  stopAll(): void {
    for (const job of this.jobs.values()) job.stop();
  }

  /**
   * Stop scheduling, then wait (up to `shutdownTimeout`) for jobs that are mid-run,
   * so they finish before other modules close the connections they use.
   */
  // Runs in the beforeApplicationShutdown phase, so jobs finish while the
  // connections they use (closed in onApplicationShutdown) are still open.
  async beforeApplicationShutdown(): Promise<void> {
    // A job a running callback starts, during the wait or after it times out, stays stopped.
    this.closed = true;
    this.stopAll();
    const running = this.list().filter((j) => j.running);

    if (running.length === 0) return;

    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<'timeout'>((resolve) => {
      // setTimeout clamps delays above 2^31-1 ms (and Infinity) to ~1 ms: treat those as "wait forever".
      if (Number.isFinite(this.shutdownTimeout) && this.shutdownTimeout <= MAX_TIMER_MS) {
        timer = setTimeout(() => resolve('timeout'), this.shutdownTimeout);
      }
    });
    const result = await Promise.race([
      Promise.all(running.map((j) => j.idle())).then(() => 'done' as const),
      timedOut,
    ]);

    clearTimeout(timer);
    this.stopAll();

    if (result === 'timeout') {
      const still = running.filter((j) => j.running).map((j) => j.name);

      this.logger.warn(
        `shutdown timed out after ${this.shutdownTimeout}ms; still running: ${still.join(', ')}`,
      );
    }
  }

  /** Refuses once closed; otherwise registers the job again if it left (finished or deleted). */
  private starting(job: ScheduledJob): boolean {
    if (this.closed) {
      this.logger.warn(`"${job.name}" was not started: the app is shutting down`);

      return false;
    }

    // Registered, stopAll() and shutdown reach it: a deleted job started again would otherwise run on.
    if (this.jobs.get(job.name) !== job) this.add(job);

    return true;
  }

  private add(job: ScheduledJob): ScheduledJob {
    if (this.jobs.has(job.name))
      throw new Error(`A scheduled job named "${job.name}" already exists`);

    this.jobs.set(job.name, job);

    return job;
  }
}
