// Helpers for the bunavel/sql/migrations tests on SQLite: clients closed after each test, and
// folders of migration files in a temp folder removed after the file.
import { afterAll, afterEach } from 'bun:test';
import { SQL } from 'bun';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { NamedMigration } from 'bunavel/sql/migrations';
import { tempDir } from './cli-harness';

/** Registers the cleanup hooks of a test file; returns its client and folder makers. */
export function migrationsSandbox(prefix: string) {
  const { dir, cleanup } = tempDir(prefix);
  const clients: SQL[] = [];
  let seq = 0;

  afterAll(cleanup);

  afterEach(async () => {
    while (clients.length) await clients.pop()!.close();
  });

  return {
    dir,
    /** A client closed after the test (in memory by default). */
    open(url = ':memory:'): SQL {
      const sql = new SQL(url);

      clients.push(sql);

      return sql;
    },
    /** A fresh folder of migration files: name → contents. */
    folder(files: Record<string, string>): string {
      const path = join(dir, `m${++seq}`);

      mkdirSync(path, { recursive: true });

      for (const [name, text] of Object.entries(files)) writeFileSync(join(path, name), text);

      return path;
    },
    /** A fresh file name in the temp folder. */
    file(name: string): string {
      return join(dir, `${++seq}-${name}`);
    },
  };
}

/** A migration file creating `table`, and dropping it in down(). */
export const createTable = (table: string) => `import type { SQL } from 'bun';
export async function up(sql: SQL) { await sql.unsafe('create table ${table} (id integer primary key)'); }
export async function down(sql: SQL) { await sql.unsafe('drop table ${table}'); }
`;

/** The app's tables in a SQLite database (not bunavel_* or sqlite_*), by name. */
export const tables = async (sql: SQL) =>
  (
    await sql<Array<{ name: string }>>`
      select name from sqlite_master where type = 'table' and name not like 'bunavel_%'
      and name not like 'sqlite_%' order by name`
  ).map((r) => r.name);

/** The rows of bunavel_migrations, by batch and name. */
export const rows = async (sql: SQL) => [
  ...(await sql<Array<{ name: string; batch: number }>>`
    select name, batch from bunavel_migrations order by batch, name`),
];

/** In-memory migrations that log what ran, for order checks. */
export function logged(names: string[], log: string[]): NamedMigration[] {
  return names.map((name) => ({
    name,
    up: () => void log.push(`up ${name}`),
    down: () => void log.push(`down ${name}`),
  }));
}
