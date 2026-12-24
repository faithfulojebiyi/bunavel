import type { SQL } from 'bun';
import {
  bigintType,
  createTableTail,
  isCreateRace,
  isMissingTable,
  quoteIdentifier,
  retryStatement,
  type SqlDialectName,
} from '@bunavel/store-kit';
import type { MigrationRecord } from './interfaces/migration-record.interface';
import { byName } from './utils/by-name';

/**
 * The table recording applied migrations: a row per migration with its batch and when it ran
 * (epoch ms, the app's clock).
 */
export class MigrationTable {
  constructor(
    private readonly dialect: SqlDialectName,
    readonly name: string,
  ) {}

  /** Creates the table when it is missing. */
  async ensure(sql: SQL): Promise<void> {
    const ddl =
      `create table if not exists ${quoteIdentifier(this.dialect, this.name)} (` +
      'name varchar(255) not null primary key, batch integer not null, ' +
      `applied_at ${bigintType(this.dialect)} not null)${createTableTail(this.dialect)}`;

    // Another instance creating it at the same moment (Postgres): try again, it's there then.
    await retryStatement(() => sql.unsafe(ddl), isCreateRace);
  }

  /**
   * Every row, oldest batch first, then by name in the order `up()` runs them (sorted here, not
   * by the database, whose collation may ignore case); none when the table is missing.
   */
  async records(sql: SQL): Promise<MigrationRecord[]> {
    try {
      const rows = await sql<Array<{ name: string; batch: unknown; applied_at: unknown }>>`
        select name, batch, applied_at from ${sql(this.name)}`;

      return rows
        .map((r) => ({
          name: r.name,
          batch: Number(r.batch),
          appliedAt: new Date(Number(r.applied_at)),
        }))
        .sort((a, b) => a.batch - b.batch || byName(a.name, b.name));
    } catch (error) {
      if (isMissingTable(error)) return [];

      throw error;
    }
  }

  /** Whether `name` has a row. */
  async has(sql: SQL, name: string): Promise<boolean> {
    const rows = await sql`select 1 as one from ${sql(this.name)} where name = ${name}`;

    return rows.length > 0;
  }

  /** The newest batch recorded, 0 with none. */
  async lastBatch(sql: SQL): Promise<number> {
    const [row] = await sql<Array<{ b: unknown }>>`
      select max(batch) as b from ${sql(this.name)}`;

    return row?.b === null || row?.b === undefined ? 0 : Number(row.b);
  }

  async insert(sql: SQL, name: string, batch: number): Promise<void> {
    await sql`insert into ${sql(this.name)} (name, batch, applied_at)
              values (${name}, ${batch}, ${Date.now()})`;
  }

  async remove(sql: SQL, name: string): Promise<void> {
    await sql`delete from ${sql(this.name)} where name = ${name}`;
  }
}
