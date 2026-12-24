/** Where the package logs. Default: the console, prefixed `[bunavel:notifications]`. */
export interface NotificationsLogger {
  debug(message: string): void;
  warn(message: string, error?: unknown): void;
  error(message: string, error: unknown): void;
}
