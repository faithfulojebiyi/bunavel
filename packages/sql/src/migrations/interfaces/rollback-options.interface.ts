/** `Migrator.rollback(options)`. */
export interface RollbackOptions {
  /** Roll back this many migrations, newest first, instead of the last batch. */
  readonly steps?: number;
}
