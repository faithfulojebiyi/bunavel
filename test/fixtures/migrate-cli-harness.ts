// Helpers for the `bunavel migrate` and `bunavel seed` tests: temp projects with migration
// files, SQLite queries, and the CLI spawned in a process of its own (both commands run a child).
import { afterAll } from 'bun:test';
import { SQL } from 'bun';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BIN, tempDir } from './cli-harness';

/** Registers the temp folder's cleanup; returns its path and a project maker. */
export function migrateSandbox(prefix: string) {
  const { dir, cleanup } = tempDir(prefix);
  let seq = 0;

  afterAll(cleanup);

  return {
    dir,
    /** A fresh file path in the temp folder. */
    file: (name: string) => join(dir, `${++seq}-${name}`),
    /** A project folder with these migration files in src/database/migrations. */
    project(files: Record<string, string> = {}, config?: object): string {
      const root = join(dir, `p${++seq}`);
      const migrations = join(root, 'src', 'database', 'migrations');

      mkdirSync(migrations, { recursive: true });
      writeFileSync(join(root, 'package.json'), '{"name":"p","private":true}');

      if (config) writeFileSync(join(root, 'bunavel.json'), JSON.stringify(config));

      for (const [name, text] of Object.entries(files)) writeFileSync(join(migrations, name), text);

      return root;
    },
  };
}

/** A JavaScript migration creating `name`, and dropping it in down(). */
export const tableMigration = (
  name: string,
) => `export async function up(sql) { await sql.unsafe('create table ${name} (id integer)'); }
export async function down(sql) { await sql.unsafe('drop table ${name}'); }
`;

/** Rows of a query on a SQLite file, on a client of its own. */
export async function query<T>(file: string, text: string): Promise<T[]> {
  const sql = new SQL(`sqlite://${file}`);

  try {
    return [...(await sql.unsafe<T[]>(text))];
  } finally {
    await sql.close();
  }
}

/** Runs the CLI in a process of its own; an `env` value of undefined removes the variable. */
export async function spawnCli(
  args: string[],
  cwd: string,
  env: Record<string, string | undefined> = {},
) {
  const merged: Record<string, string | undefined> = { ...process.env, NO_COLOR: '1', ...env };

  for (const [key, value] of Object.entries(merged)) if (value === undefined) delete merged[key];

  const proc = Bun.spawn([process.execPath, BIN, ...args], {
    cwd,
    env: merged,
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [out, err, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);

  return { code, out, err };
}
