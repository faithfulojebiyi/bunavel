/**
 * Where the module and the SDK log: the app's logger, or the console by default. The SDK's
 * per-run lines ("Task run completed") come in at `debug`.
 */
export interface HatchetLogger {
  debug(message: string): void;
  warn(message: string, error?: unknown): void;
  error(message: string, error?: unknown): void;
}
