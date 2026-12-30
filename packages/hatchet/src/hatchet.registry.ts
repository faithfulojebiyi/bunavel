import { inject, ModuleRef } from '@bunavel/core';
import { SHUTDOWN_SIGNAL } from '@bunavel/http';
import type { Worker } from '@hatchet-dev/typescript-sdk/v1';
import { Hatchet } from './hatchet.client';
import { HATCHET_OPTIONS } from './hatchet.constants';
import { findHandlers } from './hatchet.explorer';
import type { HatchetWorkerState } from './hatchet.types';
import type { RegisteredTask, RegisteredWorkflow } from './interfaces/registered-task.interface';
import { checkComplete, groupHandlers, type HandledContracts } from './utils/group-handlers';
import { RunningHandlers } from './utils/running-handlers';
import { consoleLogger } from './utils/sdk-logger';
import { workerFactory } from './worker/create-worker';
import { WorkerSupervisor } from './worker/worker-supervisor';

/** The tasks and workflows this app handles, collected at bootstrap, and the worker that runs them. */
export class HatchetRegistry {
  private readonly moduleRef = inject(ModuleRef);
  private readonly options = inject(HATCHET_OPTIONS);
  private readonly hatchet = inject(Hatchet);
  private readonly shutdown = inject(SHUTDOWN_SIGNAL);
  private readonly running = new RunningHandlers();
  private handled: HandledContracts | undefined;
  private supervisor: WorkerSupervisor | undefined;

  /** The tasks, in registration order. */
  list(): RegisteredTask[] {
    return [...(this.handled?.tasks.values() ?? [])];
  }

  /** A task by its name, whatever its case. */
  get(name: string): RegisteredTask | undefined {
    return this.handled?.tasks.get(name.toLowerCase());
  }

  /** The workflows, in registration order. */
  workflows(): RegisteredWorkflow[] {
    return [...(this.handled?.workflows.values() ?? [])];
  }

  /** A workflow by its name, whatever its case. */
  getWorkflow(name: string): RegisteredWorkflow | undefined {
    return this.handled?.workflows.get(name.toLowerCase());
  }

  /** `=== 'ACTIVE'` makes a readiness check. */
  get workerState(): HatchetWorkerState {
    return this.supervisor?.state ?? 'DISABLED';
  }

  /** The SDK's worker while it is registered, to pause it or change its labels. */
  get worker(): Worker | undefined {
    return this.supervisor?.worker;
  }

  /**
   * Resolves once the worker is registered. Rejects if this app runs none, or closes first.
   */
  ready(): Promise<void> {
    return (
      this.supervisor?.ready ??
      Promise.reject(
        new Error(
          'No Hatchet worker: it starts at bootstrap (app.init() / app.listen()), unless `worker` is false or the app has no tasks',
        ),
      )
    );
  }

  async onApplicationBootstrap(): Promise<void> {
    const handled = this.collect();

    if (!this.hatchet.connects) return;

    // A missing or malformed token fails here, not on the first request that triggers a task.
    void this.hatchet.client;

    const { worker } = this.options;

    if (worker === false || this.supervisor) return;

    checkComplete(handled);

    if (handled.tasks.size + handled.workflows.size === 0) return;

    const supervisor = new WorkerSupervisor({
      create: workerFactory(this.options, handled),
      logger: this.options.logger ?? consoleLogger,
      abortRunning: () => this.running.abort(),
      shutdownTimeout: worker?.shutdownTimeout,
    });

    this.supervisor = supervisor;
    supervisor.start();

    if (!worker?.failOnError) return;

    // app.close() during boot waits for init(): stop waiting (and connecting) then.
    const abort = () => void supervisor.close();

    if (this.shutdown.aborted) abort();
    else this.shutdown.addEventListener('abort', abort, { once: true });

    try {
      await supervisor.firstAttempt;
    } catch (error) {
      await supervisor.close();
      // A retried init() starts a new worker.
      this.supervisor = undefined;

      throw new Error(
        `Hatchet worker failed to start: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      );
    } finally {
      this.shutdown.removeEventListener('abort', abort);
    }
  }

  /** Stop taking tasks and wait for the running ones, while the rest of the app is still up. */
  async beforeApplicationShutdown(): Promise<void> {
    await this.supervisor?.close();
  }

  /**
   * Collect the tasks; idempotent. Bootstrap calls it, and so does `bunavel/hatchet/testing`,
   * which runs tasks without bootstrapping the app.
   * @internal
   */
  collect(): HandledContracts {
    return (this.handled ??= groupHandlers(
      findHandlers(this.moduleRef.container.modules, this.running),
    ));
  }
}
