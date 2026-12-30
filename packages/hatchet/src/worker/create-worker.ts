import type { Worker } from '@hatchet-dev/typescript-sdk/v1';
import type { HatchetModuleOptions } from '../interfaces/hatchet-module-options.interface';
import { closeClient } from '../utils/close-client';
import { createSdkClient } from '../utils/create-sdk-client';
import type { SdkHatchet } from '../utils/peers';
import { consoleLogger } from '../utils/sdk-logger';
import type { HandledContracts } from '../utils/group-handlers';
import { withoutSignalHandlers } from '../utils/without-signal-handlers';
import { declareTask, declareWorkflow } from './declare';
import { heartbeatFallback } from './heartbeat-fallback';

/** A worker, not started yet, and what to call once it has stopped. */
export interface WorkerConnection {
  worker: Worker;
  /** Close the client the worker had to itself. */
  dispose(): void;
}

/**
 * Makes workers for what the app handles, registering it with Hatchet each time. Each worker gets a
 * client of its own: stopping a worker also stops the listeners of its client, which would break
 * the app's client, or the worker that replaces this one.
 */
export function workerFactory(
  options: HatchetModuleOptions,
  handled: HandledContracts,
): () => Promise<WorkerConnection> {
  // Kept from an attempt that failed to register, so a long outage doesn't pile up clients.
  let unused: SdkHatchet | undefined;

  return async () => {
    const client = (unused ??= createSdkClient(options));
    const worker = await register(client, options, handled);

    unused = undefined;
    heartbeatFallback(worker, options.logger ?? consoleLogger);

    return { worker, dispose: () => closeClient(client) };
  };
}

function register(
  client: SdkHatchet,
  options: HatchetModuleOptions,
  handled: HandledContracts,
): Promise<Worker> {
  const { name = 'bunavel', slots, durableSlots, labels } = options.worker || {};
  const workflows = [
    ...[...handled.tasks.values()].map((task) => declareTask(client, task)),
    ...[...handled.workflows.values()].map((workflow) => declareWorkflow(client, workflow)),
  ];

  // The SDK adds its signal listeners before worker() returns its promise.
  return withoutSignalHandlers(() =>
    client.worker(name, {
      handleKill: false,
      workflows: workflows as never[],
      ...(slots === undefined ? {} : { slots }),
      ...(durableSlots === undefined ? {} : { durableSlots }),
      ...(labels === undefined ? {} : { labels }),
    }),
  );
}
