import type { SdkHatchet } from './peers';

/** What this uses of the SDK's pooled listener. */
interface PooledListener {
  init(): Promise<void>;
  signal: AbortController;
  client: { client: unknown; logger: unknown };
}

/**
 * End the streams a client opens the first time a run's result is awaited: one for runs it
 * triggered, one for runs looked up by id. The SDK has no way to close them, reopens them
 * whenever they end, and they keep the process alive.
 */
export function closeClient(client: SdkHatchet): void {
  for (const listener of [client._listener, client._admin?.listenerClient]) {
    const pooled = listener?.pooledListener as unknown as PooledListener | undefined;

    if (!listener || !pooled) continue;

    // Called again when a stream ends...
    pooled.init = () => Promise.resolve();
    // ...and one waiting to reconnect subscribes when its delay is over: give it nothing to.
    pooled.client = {
      logger: { debug() {}, info() {}, warn() {}, error() {} },
      client: {
        subscribeToWorkflowRuns() {
          throw new Error('closed');
        },
      },
    };
    pooled.signal.abort();
    listener.pooledListener = undefined;
  }
}
