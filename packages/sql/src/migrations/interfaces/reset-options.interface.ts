/** `Migrator.reset(options)`. */
export interface ResetOptions {
  /** Run even in production (`NODE_ENV` or `BUN_ENV` is `production`). */
  readonly force?: boolean;
}
