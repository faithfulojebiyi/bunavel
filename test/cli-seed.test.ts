// `bunavel seed` and `generate migration|seeder`, end to end: the seed runner boots
// test/fixtures/seed-app (or not), with SQLite files for the seeded rows.
import { describe, expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { runCli } from './fixtures/cli-harness';
import { migrateSandbox, query, spawnCli } from './fixtures/migrate-cli-harness';

const { project, file } = migrateSandbox('bunavel-seed-');
const SEED_APP = join(import.meta.dir, 'fixtures', 'seed-app');

describe('bunavel generate migration|seeder', () => {
  test('a timestamped migration that migrate runs and rolls back', async () => {
    const root = project();
    const gen = await runCli(['g', 'migration', 'create-users'], root);

    expect(gen.code).toBe(0);

    const [written] = readdirSync(join(root, 'src', 'database', 'migrations'));

    expect(written).toMatch(/^\d{14}-create-users\.ts$/);
    expect(readFileSync(join(root, 'src', 'database', 'migrations', written!), 'utf8')).toContain(
      'create table users (',
    );

    const url = ['--url', `sqlite://${join(root, 'dev.db')}`];

    expect((await spawnCli(['migrate', ...url], root)).out).toContain('Applied 1 migration');
    expect((await spawnCli(['migrate', 'rollback', ...url], root)).out).toContain('Rolled back 1');
  });

  test('other names scaffold an empty up() and down(), not a table', async () => {
    const root = project();

    expect((await runCli(['g', 'migration', 'add-email-to-users'], root)).code).toBe(0);

    const [name] = readdirSync(join(root, 'src', 'database', 'migrations'));
    const text = readFileSync(join(root, 'src', 'database', 'migrations', name!), 'utf8');

    expect(name).toMatch(/^\d{14}-add-email-to-users\.ts$/);
    expect(text).not.toContain('create table');
    expect(text).toContain('// await sql`alter table users add column email text`;');
    expect(text).toContain('export async function down(sql: SQL)');
  });

  test('a seeder in database/seeders (the config folder when set); no folders in names', async () => {
    const root = project({}, { database: { seeders: 'seeds' } });

    expect((await runCli(['g', 'seeder', 'users'], root)).code).toBe(0);
    expect(readFileSync(join(root, 'src', 'seeds', 'users.seeder.ts'), 'utf8')).toContain(
      'export async function seed(sql: SQL, context: SeederContext)',
    );

    const nested = await runCli(['g', 'migration', 'admin/create-roles'], root);

    expect(nested.code).toBe(1);
    expect(nested.err).toContain('A migration name has no folders');
  });
});

describe('bunavel seed', () => {
  test('boots the app, runs every seeder in order with --url', async () => {
    const db = file('seed.db');
    const run = await spawnCli(['seed', '--url', `sqlite://${db}`], SEED_APP);

    expect(run.err).toBe('');
    expect(run.code).toBe(0);
    expect(run.out).toContain('(app: src/app.module.ts)');
    expect(run.out).toMatch(/seeded {2}01-greetings {2}\d+ ms/);
    expect(run.out).toContain('Ran 2 seeders.');
    expect(await query(db, 'select seeder, text from seeded')).toEqual([
      { seeder: '01-greetings', text: 'hello seed' },
      { seeder: 'users', text: 'default export' },
    ]);
  });

  test("named seeders only; the app's SqlModule connection without --url; --no-app", async () => {
    const db = file('seed.db');
    const one = await spawnCli(['seed', 'greetings'], SEED_APP, {
      SEED_APP_DB: `sqlite://${db}`,
    });

    expect(one.code).toBe(0);
    expect(one.out).toContain('Ran 1 seeder.');
    expect(await query(db, 'select text from seeded')).toEqual([{ text: 'hello seed' }]);

    const bare = await spawnCli(
      ['seed', 'greetings', '--no-app', '--url', `sqlite://${db}`],
      SEED_APP,
    );

    expect(bare.out).toContain('(no app)');
    expect(await query(db, 'select text from seeded order by rowid')).toEqual([
      { text: 'hello seed' },
      { text: 'no app' },
    ]);
  });

  test('an unknown seeder, or no database at all, exits 1', async () => {
    const db = file('seed.db');
    const unknown = await spawnCli(['seed', 'nope', '--url', `sqlite://${db}`], SEED_APP);

    expect(unknown.code).toBe(1);
    expect(unknown.err).toContain('No seeder named "nope" (seeders: 01-greetings, 02-users).');

    const env = { DATABASE_URL: undefined, SEED_APP_DB: undefined };
    const empty = await spawnCli(['seed', '--url', ''], SEED_APP, env);

    expect(empty.code).toBe(1);
    expect(empty.err).toContain('No database: pass --url');

    const none = await spawnCli(['seed', '--no-app'], SEED_APP, env);

    expect(none.code).toBe(1);
    expect(none.err).toContain('No database: pass --url');
  });

  test('an app without SqlModule: DATABASE_URL; an empty --url does not hide it', async () => {
    const db = file('seed.db');
    const run = await spawnCli(['seed', 'users', '--url', ''], SEED_APP, {
      DATABASE_URL: `sqlite://${db}`,
      SEED_APP_DB: undefined,
    });

    expect(run.code).toBe(0);
    expect(await query(db, 'select seeder from seeded')).toEqual([{ seeder: 'users' }]);
  });

  test('a relative SQLite --url is relative to where the command runs', async () => {
    const name = `rel-${Bun.randomUUIDv7()}.db`;
    const here = join(SEED_APP, 'src', name);

    try {
      const run = await spawnCli(
        ['seed', 'users', '--url', `sqlite://${name}`],
        join(SEED_APP, 'src'),
      );

      expect(run.code).toBe(0);
      expect(existsSync(here)).toBe(true);
      expect(existsSync(join(SEED_APP, name))).toBe(false);
    } finally {
      rmSync(here, { force: true });
      rmSync(join(SEED_APP, name), { force: true });
    }
  });
});
