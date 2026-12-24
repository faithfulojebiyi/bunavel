/** A signal that aborts after `timeout` ms, or when `signal` does. */
export function channelSignal(timeout: number, signal: AbortSignal | undefined): AbortSignal {
  const timer = AbortSignal.timeout(timeout);

  return signal ? AbortSignal.any([signal, timer]) : timer;
}
