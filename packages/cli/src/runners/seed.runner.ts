// Run by `bunavel seed` as `bun <this file> <json>`, in the app's folder, with
// `{ dir, only, module }`: boots the root module the module file exports (without a server)
// when one is given, runs the seeders with the app's Sql connection (else $BUNAVEL_SEED_URL,
// the --url flag, which wins, else $DATABASE_URL), then closes what it opened.
import type { SQL } from 'bun';
import { dirname } from 'node:path';
import type { Class } from '@bunavel/core';
import type { SeedPayload } from '../interfaces/seed-payload.interface';
import { findRootModule } from '../utils/find-root-module';
import { loadEntry } from '../utils/load-entry';
import { openDatabase } from '../utils/open-database';

type Http = typeof import('@bunavel/http');
type SqlEntry = typeof import('@bunavel/sql');
type Migrations = typeof import('@bunavel/sql/migrations');
type App = Awaited<ReturnType<Http['Bunavel']['createApplicationContext']>>;

function fail(message: string): never {
  console.error(`bunavel seed: ${message}`);
  process.exit(1);
}

const { dir, only, module } = JSON.parse(process.argv[2] ?? 'null') as SeedPayload;
const base = module ? dirname(module) : dir;
const { runSeeders } = await loadEntry<Migrations>(
  'bunavel/sql/migrations',
  () => import('@bunavel/sql/migrations'),
  base,
);
let app: App | undefined;

if (module) {
  let root: Class;

  try {
    root = findRootModule((await import(module)) as Record<string, unknown>, module);
  } catch (error) {
    fail((error as Error).message);
  }

  const { Bunavel } = await loadEntry<Http>('bunavel', () => import('@bunavel/http'), base);

  // A boot error is thrown as it is, with its stack.
  app = await Bunavel.createApplicationContext(root);
}

/**
 * The app's default SqlModule connection; undefined when the app provides none (no SqlModule,
 * or only named connections). Any other error (a provider that fails to build) is thrown.
 */
async function appSql(): Promise<SQL | undefined> {
  if (!app) return undefined;

  const { Sql } = await loadEntry<SqlEntry>('bunavel/sql', () => import('@bunavel/sql'), base);

  try {
    return app.get(Sql);
  } catch (error) {
    // get()'s error for a token no module provides.
    if (((error as Error)?.message ?? '').startsWith('Cannot find ')) return undefined;

    throw error;
  }
}

// `||`, as migrate: an empty --url doesn't hide the app's connection or DATABASE_URL.
const flagUrl = process.env.BUNAVEL_SEED_URL || undefined;
let shared: SQL | undefined;

try {
  shared = flagUrl ? undefined : await appSql();
} catch (error) {
  await app?.close();
  fail(`the app's Sql connection: ${(error as Error)?.message ?? String(error)}`);
}

const url = flagUrl || process.env.DATABASE_URL;

if (!shared && !url) {
  await app?.close();
  fail('No database: pass --url, register SqlModule in the app, or set DATABASE_URL.');
}

// A client opened here is closed here; the app's is closed with the app.
let own: SQL | undefined;

try {
  own = shared ? undefined : openDatabase(url!, false);
} catch (error) {
  await app?.close();
  fail((error as Error).message);
}

const sql = shared ?? own!;
let code = 0;

try {
  const names = await runSeeders(sql, {
    directory: dir,
    only,
    app,
    onSeeded: (name, ms) => console.log(`  seeded  ${name}  ${Math.round(ms)} ms`),
  });

  if (names.length === 0) console.log('No seeders to run.');
  else console.log(`Ran ${names.length} seeder${names.length === 1 ? '' : 's'}.`);
} catch (error) {
  console.error(`bunavel seed: ${(error as Error)?.message ?? String(error)}`);
  code = 1;
} finally {
  await own?.close();
  await app?.close();
}

process.exit(code);
