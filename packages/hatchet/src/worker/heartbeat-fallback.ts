import type { Worker } from '@hatchet-dev/typescript-sdk/v1';
import type { HatchetLogger } from '../interfaces/hatchet-logger.interface';

/** What this uses of the SDK's worker, none of it public. test/hatchet-sdk.test.ts checks it. */
interface Internal {
  createListener?: () => Promise<{ heartbeat?: Heartbeat }>;
}

interface Heartbeat {
  start(): Promise<void>;
  stop(): Promise<void>;
  workerId: string;
  client: {
    heartbeat(beat: object, options: { signal: AbortSignal }): Promise<unknown>;
  };
  heartbeatWorker?: { once(event: 'error', listener: (error: unknown) => void): unknown };
}

/** The SDK's own interval and timeout. */
const INTERVAL_MS = 4_000;
const TIMEOUT_MS = 5_000;

/**
 * Send `worker`'s heartbeats from this thread when the SDK's thread for them fails. That thread
 * runs a file of the SDK's, which isn't there once `bun build` inlined the SDK; the SDK doesn't
 * notice, and Hatchet sends no tasks to a worker without heartbeats. Call it before `start()`.
 */
export function heartbeatFallback(worker: Worker, logger: HatchetLogger): void {
  const internal = worker._internal as unknown as Internal | undefined;
  const createListener = internal?.createListener?.bind(internal);

  if (!internal || !createListener) return;

  internal.createListener = async () => {
    const listener = await createListener();

    if (listener.heartbeat) wrap(listener.heartbeat, logger);

    return listener;
  };
}

function wrap(heartbeat: Heartbeat, logger: HatchetLogger): void {
  const start = heartbeat.start.bind(heartbeat);
  const stop = heartbeat.stop.bind(heartbeat);
  let thread: Heartbeat['heartbeatWorker'];
  let failed = false;
  let stopped = false;
  let timer: ReturnType<typeof setInterval> | undefined;

  const beat = () =>
    heartbeat.client
      .heartbeat(
        { workerId: heartbeat.workerId, heartbeatAt: new Date() },
        { signal: AbortSignal.timeout(TIMEOUT_MS) },
      )
      .catch((error: unknown) =>
        logger.debug(`Hatchet worker: failed to send a heartbeat: ${String(error)}`),
      );

  const sendFromHere = () => {
    if (timer || stopped) return;

    timer = setInterval(beat, INTERVAL_MS);
    void beat();
  };

  const fallBack = (error: unknown) => {
    if (!failed)
      logger.warn(
        "Hatchet worker: the SDK's heartbeat thread failed, as it does in a bundled app; sending heartbeats from the main thread",
        error,
      );

    failed = true;
    sendFromHere();
  };

  // Called again each time the SDK's stream reconnects.
  heartbeat.start = async () => {
    stopped = false;

    if (failed) return sendFromHere();

    try {
      await start();
    } catch (error) {
      return fallBack(error);
    }

    if (heartbeat.heartbeatWorker === thread) return;

    thread = heartbeat.heartbeatWorker;
    thread?.once('error', fallBack);
  };

  heartbeat.stop = async () => {
    stopped = true;
    clearInterval(timer);
    timer = undefined;
    await stop();
  };
}
