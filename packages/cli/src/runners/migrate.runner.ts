// Run by `bunavel migrate` as `bun <this file> <json>`, in the app's folder, with
// `{ action, dir, table, steps, force }`: opens $BUNAVEL_MIGRATE_URL (the --url flag), else
// $DATABASE_URL (from the app's .env files, which this process loads), and runs the action
// with the app's own bunavel/sql/migrations.
import type { SQL } from 'bun';
import { relative } from 'node:path';
import type { MigratePayload } from '../interfaces/migrate-payload.interface';
import { isProduction } from '../utils/is-production';
import { loadEntry } from '../utils/load-entry';
import { openDatabase } from '../utils/open-database';
import { urlDialect } from '../utils/url-dialect';

type Migrations = typeof import('@bunavel/sql/migrations');
type MigratorInstance = InstanceType<Migrations['Migrator']>;

function fail(message: string): never {
  console.error(`bunavel migrate: ${message}`);
  process.exit(1);
}

const payload = JSON.parse(process.argv[2] ?? 'null') as MigratePayload;
const url = process.env.BUNAVEL_MIGRATE_URL || process.env.DATABASE_URL;

if (!url) fail('No database: pass --url or set DATABASE_URL (in .env or the environment).');

// Before connecting: the flag to name is --force, not the API's { force: true }.
if (payload.action === 'reset' && !payload.force && isProduction())
  fail(
    'refusing to roll back every migration in production (NODE_ENV or BUN_ENV is production); pass --force to do it anyway',
  );

let dialect: string;

try {
  dialect = urlDialect(url);
} catch (error) {
  fail((error as Error).message);
}

const count = (n: number) => `${n} migration${n === 1 ? '' : 's'}`;
const where = relative(process.cwd(), payload.dir) || '.';
const { Migrator } = await loadEntry<Migrations>(
  'bunavel/sql/migrations',
  () => import('@bunavel/sql/migrations'),
  payload.dir,
);
// status only reads: a mistyped SQLite path must not leave an empty database behind.
const readOnly = dialect === 'sqlite' && payload.action === 'status';
let sql: SQL;

try {
  sql = openDatabase(url, readOnly);
} catch (error) {
  fail((error as Error).message);
}

let migrator: MigratorInstance;

try {
  migrator = new Migrator(sql, {
    directory: payload.dir,
    table: payload.table ?? undefined,
    onMigrated: (name, direction, ms) =>
      console.log(`  ${direction === 'up' ? 'up  ' : 'down'}  ${name}  ${Math.round(ms)} ms`),
  });
} catch (error) {
  fail((error as Error).message.replace(/^Migrator: /, ''));
}

/** Prints every migration's state; 1 when some are pending. */
async function status(): Promise<number> {
  const states = await migrator.status();

  if (states.length === 0) {
    console.log(`No migrations in ${where} (${dialect}).`);

    return 0;
  }

  for (const s of states) {
    const batch = s.batch === undefined ? '        ' : `batch ${String(s.batch).padEnd(2)}`;
    const note = s.status === 'missing' ? '  (no file)' : '';

    console.log(`  ${s.status.padEnd(7)}  ${batch}  ${s.name}${note}`);
  }

  const pending = states.filter((s) => s.status === 'pending').length;
  const missing = states.filter((s) => s.status === 'missing').length;

  if (missing > 0)
    console.error(`${count(missing)} recorded but not found in ${where}: renamed or deleted?`);

  if (pending === 0) {
    console.log(`Up to date (${dialect}).`);

    return 0;
  }

  console.error(`${count(pending)} pending. Run: bunavel migrate`);

  return 1;
}

async function run(): Promise<number> {
  if (payload.action === 'status') return status();

  if (payload.action === 'up') {
    const { names, batch } = await migrator.up();

    console.log(
      names.length === 0
        ? `Nothing to migrate (${dialect}).`
        : `Applied ${count(names.length)} as batch ${batch} (${dialect}).`,
    );

    return 0;
  }

  const { names } =
    payload.action === 'rollback'
      ? await migrator.rollback({ steps: payload.steps ?? undefined })
      : await migrator.reset({ force: payload.force });

  console.log(
    names.length === 0
      ? `Nothing to roll back (${dialect}).`
      : `Rolled back ${count(names.length)} (${dialect}).`,
  );

  return 0;
}

let code: number;

try {
  code = await run();
} catch (error) {
  const message = (error as Error)?.message ?? String(error);

  console.error(
    `bunavel migrate: ${
      readOnly && /unable to open database file/i.test(message)
        ? 'No SQLite database at that path (status never creates one).'
        : message
    }`,
  );
  code = 1;
} finally {
  await sql.close();
}

process.exit(code);
