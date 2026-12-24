/**
 * @internal Runs one step of a send (a `via()`, or a channel's render, queueing and delivery)
 * once a concurrency slot is free, with a signal that aborts at the timeout, which starts then.
 * The step's promise loses to the signal: a step that never settles can't hold the send.
 */
export type AttemptRunner = <T>(fn: (signal: AbortSignal) => Promise<T>) => Promise<T>;
