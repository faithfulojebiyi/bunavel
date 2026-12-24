const VERBS = { up: 'failed', down: 'failed to roll back', load: "can't be read" } as const;

/**
 * A migration that threw (`direction` `up` or `down`): its own transaction rolled back (but see
 * MySQL, whose DDL commits at once), and the migrations before it in the run stay applied and
 * recorded. Or a migration file that can't be read (`load`: a `.sql` line that is almost a
 * marker), found before anything runs. `cause` is the error.
 */
export class MigrationError extends Error {
  override readonly name = 'MigrationError';

  constructor(
    /** The migration that failed. */
    readonly migration: string,
    readonly direction: 'up' | 'down' | 'load',
    cause: unknown,
  ) {
    super(
      `Migration ${migration} ${VERBS[direction]}: ${(cause as Error)?.message ?? String(cause)}`,
      { cause },
    );
  }
}
