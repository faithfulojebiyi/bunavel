import type { SQL } from 'bun';
import {
  detectDialect,
  ensureBusyTimeout,
  type SqlDialectName,
  withSessionLock,
} from '@bunavel/store-kit';
import type { MigrationRecord } from './interfaces/migration-record.interface';
import type { MigrationResult } from './interfaces/migration-result.interface';
import type { MigrationState } from './interfaces/migration-state.interface';
import type { MigratorOptions } from './interfaces/migrator-options.interface';
import type { NamedMigration } from './interfaces/named-migration.interface';
import type { ResetOptions } from './interfaces/reset-options.interface';
import type { RollbackOptions } from './interfaces/rollback-options.interface';
import { MigrationError } from './migration-error';
import { MigrationTable } from './migration-table';
import { DEFAULT_MIGRATIONS_TABLE } from './migrations.constants';
import { byName } from './utils/by-name';
import { checkTableName } from './utils/check-table-name';
import { checkUniqueNames } from './utils/check-unique-names';
import { isProduction } from './utils/is-production';
import { loadMigrations } from './utils/load-migrations';
import { lockNames } from './utils/lock-names';

type Direction = 'up' | 'down';
type Body = (sql: SQL) => Promise<void>;

/**
 * The app's own migrations on a Bun SQL client (Postgres, MySQL/MariaDB, SQLite): `up()`
 * applies the pending ones in name order as one batch, `rollback()` undoes the last batch
 * (or the last N), `reset()` undoes them all, `status()` lists them. Each migration runs in a
 * transaction of its own with the row recording it, and a run holds a database-wide lock, so
 * two deploys migrating at once apply each migration once.
 *
 *   const migrator = new Migrator(sql, { directory: 'src/database/migrations' });
 *   await migrator.up();
 */
export class Migrator {
  readonly dialect: SqlDialectName;
  /** The table recording applied migrations. */
  readonly table: string;
  private readonly store: MigrationTable;

  constructor(
    private readonly sql: SQL,
    private readonly options: MigratorOptions,
  ) {
    if ((options.directory === undefined) === (options.migrations === undefined))
      throw new Error('Migrator: give either directory or migrations');

    this.dialect = detectDialect(
      sql,
      (adapter) =>
        new Error(`Migrator: unsupported adapter "${adapter}" (postgres, mysql, mariadb, sqlite)`),
    );
    this.table = checkTableName(options.table ?? DEFAULT_MIGRATIONS_TABLE, this.dialect);
    this.store = new MigrationTable(this.dialect, this.table);
  }

  /** Every migration found, loaded, in the order `up()` runs them. */
  async migrations(): Promise<NamedMigration[]> {
    if (!this.options.migrations) return loadMigrations(this.options.directory!);

    const list = [...this.options.migrations].sort((a, b) => byName(a.name, b.name));

    checkUniqueNames(
      list.map((m) => m.name),
      'migration',
    );

    return list;
  }

  /**
   * Every migration found or recorded, in name order: applied, pending, or missing (recorded
   * with no migration of that name found). Reads only: the table isn't created.
   */
  async status(): Promise<MigrationState[]> {
    const migrations = await this.migrations();
    const records = new Map((await this.store.records(this.sql)).map((r) => [r.name, r]));
    const names = [...new Set([...migrations.map((m) => m.name), ...records.keys()])].sort(byName);
    const found = new Set(migrations.map((m) => m.name));

    return names.map((name) => {
      const record = records.get(name);

      if (!record) return { name, status: 'pending' };

      return {
        name,
        status: found.has(name) ? 'applied' : 'missing',
        batch: record.batch,
        appliedAt: record.appliedAt,
      };
    });
  }

  /**
   * Apply every pending migration in name order, as one new batch. A migration that throws
   * stops the run with a MigrationError: its transaction rolls back, and the ones before it
   * stay applied and recorded.
   */
  async up(): Promise<MigrationResult> {
    const migrations = await this.migrations();

    return this.locked(async (connection) => {
      await this.store.ensure(connection);

      const recorded = new Set((await this.store.records(connection)).map((r) => r.name));
      const names: string[] = [];
      let batch = 0;

      for (const m of migrations) {
        if (recorded.has(m.name)) continue;

        const body: Body = async (tx) => {
          batch ||= (await this.store.lastBatch(tx)) + 1;
          await m.up(tx);
          await this.store.insert(tx, m.name, batch);
        };

        const due = async (tx: SQL) => !(await this.store.has(tx, m.name));

        if (await this.step(connection, m, 'up', body, due)) names.push(m.name);
      }

      return { names, batch: names.length > 0 ? batch : 0 };
    });
  }

  /** Roll back the last batch, or the last `steps` migrations, newest first. */
  async rollback(options: RollbackOptions = {}): Promise<MigrationResult> {
    const { steps } = options;

    if (steps !== undefined && !(Number.isInteger(steps) && steps > 0))
      throw new Error('Migrator.rollback: steps must be a whole number above 0');

    return this.down((newest) =>
      steps === undefined
        ? newest.filter((r) => r.batch === newest[0]?.batch)
        : newest.slice(0, steps),
    );
  }

  /**
   * Roll back every applied migration, newest first. Refused in production (`NODE_ENV` or
   * `BUN_ENV`) unless forced.
   */
  async reset(options: ResetOptions = {}): Promise<MigrationResult> {
    if (isProduction() && !options.force)
      throw new Error(
        'Migrator.reset: refusing to roll back every migration in production (NODE_ENV or BUN_ENV is production); pass { force: true } to do it anyway',
      );

    return this.down((newest) => newest);
  }

  /**
   * Roll back the records `pick` chooses from the applied ones (newest first). Every one must
   * have a `down()`: checked before any runs.
   */
  private async down(
    pick: (newest: MigrationRecord[]) => MigrationRecord[],
  ): Promise<MigrationResult> {
    const migrations = new Map((await this.migrations()).map((m) => [m.name, m]));

    return this.locked(async (connection) => {
      const targets = pick((await this.store.records(connection)).reverse());
      const stuck = targets.filter((r) => !migrations.get(r.name)?.down);

      if (stuck.length > 0)
        throw new Error(
          `Can't roll back ${stuck
            .map((r) => `${r.name} (${migrations.has(r.name) ? 'no down()' : 'not found'})`)
            .join(', ')}: nothing was rolled back.`,
        );

      const names: string[] = [];

      for (const record of targets) {
        const m = migrations.get(record.name)!;

        const body: Body = async (tx) => {
          await m.down!(tx);
          await this.store.remove(tx, m.name);
        };

        const due = (tx: SQL) => this.store.has(tx, m.name);

        if (await this.step(connection, m, 'down', body, due)) names.push(m.name);
      }

      return { names, batch: targets[0]?.batch ?? 0 };
    });
  }

  /**
   * Run `fn` holding the run's lock. Postgres and MySQL: a session lock on a reserved
   * connection, released when `fn` settles. SQLite: each step takes the write lock itself.
   */
  private async locked<T>(fn: (connection: SQL) => Promise<T>): Promise<T> {
    if (this.dialect === 'sqlite') await ensureBusyTimeout(this.sql);

    return withSessionLock(this.sql, this.dialect, lockNames(this.table), fn, {
      timeoutSeconds: this.options.lockTimeout ?? 60,
      timeoutOption: 'lockTimeout',
    });
  }

  /**
   * One migration's `body`, in a transaction unless it opted out. SQLite has no session lock,
   * so there `due` is checked again under `BEGIN IMMEDIATE`: a run in another process may have
   * done it meanwhile. A SQLite migration without a transaction has no lock at all: `due` is
   * checked just before it runs, and a second process running it at the same moment fails on
   * the record's primary key after running it too. Resolves whether it ran.
   */
  private async step(
    connection: SQL,
    m: NamedMigration,
    direction: Direction,
    body: Body,
    due: (sql: SQL) => Promise<boolean>,
  ): Promise<boolean> {
    const started = performance.now();
    const transaction = m.transaction !== false;

    const once = async (sql: SQL): Promise<boolean> => {
      if (this.dialect === 'sqlite' && !(await due(sql))) return false;

      await body(sql);

      return true;
    };

    let ran: boolean;

    try {
      if (!transaction) ran = await once(connection);
      else if (this.dialect === 'sqlite')
        ran = (await connection.begin('immediate', (tx) => once(tx))) as boolean;
      else ran = (await connection.begin((tx) => once(tx))) as boolean;
    } catch (error) {
      throw new MigrationError(m.name, direction, error);
    }

    if (ran) this.options.onMigrated?.(m.name, direction, performance.now() - started);

    return ran;
  }
}
