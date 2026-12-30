const SIGNALS = ['SIGTERM', 'SIGINT'] as const;

/**
 * Run `make` and take off the SIGTERM and SIGINT listeners it added. The SDK's worker always
 * adds its own, which stop it behind the app's back, and any listener at all keeps the signal
 * from ending the process. `app.close()` stops the worker instead.
 */
export function withoutSignalHandlers<T>(make: () => T): T {
  const before = SIGNALS.map((signal) => new Set(process.listeners(signal)));

  try {
    return make();
  } finally {
    SIGNALS.forEach((signal, i) => {
      for (const listener of process.listeners(signal))
        if (!before[i]!.has(listener)) process.off(signal, listener);
    });
  }
}
