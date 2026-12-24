// `bunavel migrate`, end to end on SQLite files: the command and its runner process, the
// project's config and .env, usage errors and concurrent runs. Seeds and generators:
// cli-seed.test.ts.
import { describe, expect, test } from 'bun:test';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { absoluteSqliteUrl } from '../packages/cli/src/utils/absolute-sqlite-url';
import { runCli } from './fixtures/cli-harness';
import { migrateSandbox, query, spawnCli, tableMigration } from './fixtures/migrate-cli-harness';

const { project } = migrateSandbox('bunavel-migrate-');

describe('bunavel migrate', () => {
  test('status, up, rollback and reset on a project', async () => {
    const root = project({
      '1-a.ts': tableMigration('a'),
      '2-b.sql': '-- up\ncreate table b (id integer);\n-- down\ndrop table b;',
    });
    const db = join(root, 'dev.db');
    const url = ['--url', `sqlite://${db}`];

    await Bun.write(db, '');
    const before = await spawnCli(['migrate', 'status', ...url], root);

    expect(before.code).toBe(1);
    expect(before.out).toContain('pending');
    expect(before.out).toContain('1-a');
    expect(before.err).toContain('2 migrations pending. Run: bunavel migrate');

    const up = await spawnCli(['migrate', ...url], root);

    expect(up.code).toBe(0);
    expect(up.out).toMatch(/up {4}1-a {2}\d+ ms/);
    expect(up.out).toContain('Applied 2 migrations as batch 1 (sqlite).');
    expect((await spawnCli(['migrate', 'up', ...url], root)).out).toContain('Nothing to migrate');

    const after = await spawnCli(['migrate', 'status', ...url], root);

    expect(after.code).toBe(0);
    expect(after.out).toContain('applied  batch 1   2-b');
    expect(after.out).toContain('Up to date (sqlite).');

    const back = await spawnCli(['migrate', 'rollback', '--step', '1', ...url], root);

    expect(back.out).toContain('down  2-b');
    expect(back.out).toContain('Rolled back 1 migration (sqlite).');

    const reset = await spawnCli(['migrate', 'reset', ...url], root);

    expect(reset.out).toContain('Rolled back 1 migration');
    expect(await query(db, "select name from sqlite_master where name in ('a', 'b')")).toEqual([]);
  });

  test('reset needs --force in production; a failing migration exits 1 naming it', async () => {
    const root = project({
      '1-a.ts': tableMigration('a'),
      '2-bad.ts': 'export async function up(sql) { await sql`select * from nowhere`; }',
    });
    const url = ['--url', `sqlite://${join(root, 'dev.db')}`];
    const failed = await spawnCli(['migrate', ...url], root);

    expect(failed.code).toBe(1);
    expect(failed.err).toContain('Migration 2-bad failed: ');
    expect(failed.out).toContain('up    1-a');

    // BUN_ENV counts as NODE_ENV does; the refusal names the flag.
    for (const production of [{ NODE_ENV: 'production' }, { BUN_ENV: 'production' }]) {
      const refused = await spawnCli(['migrate', 'reset', ...url], root, production);

      expect(refused.code).toBe(1);
      expect(refused.err).toContain('NODE_ENV or BUN_ENV is production); pass --force');
      expect(refused.err).not.toContain('{ force: true }');
    }

    const forced = await spawnCli(['migrate', 'reset', '--force', ...url], root, {
      BUN_ENV: 'production',
    });

    expect(forced.code).toBe(0);
  });

  test('a relative SQLite --url is relative to where the command runs', async () => {
    const root = project({ '1-a.ts': tableMigration('a') });
    const sub = join(root, 'src', 'deep');

    mkdirSync(sub, { recursive: true });
    expect((await spawnCli(['migrate', '--url', 'sqlite://here.db'], sub)).code).toBe(0);
    expect(readdirSync(sub)).toContain('here.db');
    expect(readdirSync(root)).not.toContain('here.db');
    expect(await query(join(sub, 'here.db'), 'select name from bunavel_migrations')).toEqual([
      { name: '1-a' },
    ]);
  });

  test("DATABASE_URL from the app's .env, or from --env-file", async () => {
    const root = project({ '1-a.ts': tableMigration('a') });

    writeFileSync(join(root, '.env'), `DATABASE_URL=sqlite://${join(root, 'env.db')}\n`);
    writeFileSync(join(root, 'other.env'), `DATABASE_URL=sqlite://${join(root, 'other.db')}\n`);

    const env = { DATABASE_URL: undefined };

    expect((await spawnCli(['migrate'], root, env)).code).toBe(0);
    expect(await query(join(root, 'env.db'), 'select name from bunavel_migrations')).toEqual([
      { name: '1-a' },
    ]);
    expect((await spawnCli(['migrate', '--env-file', 'other.env'], root, env)).code).toBe(0);
    expect(await query(join(root, 'other.db'), 'select name from bunavel_migrations')).toEqual([
      { name: '1-a' },
    ]);
  });

  test('the config names the folder and the table; --dir and --table win', async () => {
    const root = project({}, { database: { migrations: 'db/schema', table: 'schema_log' } });

    mkdirSync(join(root, 'src', 'db', 'schema'), { recursive: true });
    writeFileSync(join(root, 'src', 'db', 'schema', '1-x.ts'), tableMigration('x'));
    mkdirSync(join(root, 'other'));
    writeFileSync(join(root, 'other', '1-y.ts'), tableMigration('y'));

    const db = join(root, 'dev.db');

    expect((await spawnCli(['migrate', '--url', `sqlite://${db}`], root)).code).toBe(0);
    expect(await query(db, 'select name from schema_log')).toEqual([{ name: '1-x' }]);

    const custom = ['--dir', 'other', '--table', 'other_log', '--url', `sqlite://${db}`];

    expect((await spawnCli(['migrate', ...custom], root)).code).toBe(0);
    expect(await query(db, 'select name from other_log')).toEqual([{ name: '1-y' }]);
  });

  test('usage mistakes exit 1 with a hint', async () => {
    const root = project();
    const url = ['--url', `sqlite://${join(root, 'x.db')}`];

    expect((await runCli(['migrate', 'rolback', ...url], root)).err).toContain(
      'Did you mean "rollback"?',
    );
    expect((await runCli(['migrate', 'up', '--step', '2', ...url], root)).err).toContain(
      '--step is for "rollback"',
    );
    expect((await runCli(['migrate', 'rollback', '--step', '0', ...url], root)).err).toContain(
      '--step must be a whole number above 0',
    );
    expect((await runCli(['migrate', 'status', '--force', ...url], root)).err).toContain(
      '--force is for "reset"',
    );
    expect((await spawnCli(['migrate', '--table', 'bad-name', ...url], root)).err).toContain(
      'table must be a name',
    );
    expect((await spawnCli(['migrate', '--url', 'redis://x'], root)).err).toContain(
      'Unsupported database URL',
    );

    const missing = await runCli(
      ['migrate', 'status', '--url', `sqlite://${join(root, 'none.db')}`],
      root,
    );

    expect(missing.code).toBe(1);
    expect(readdirSync(root)).not.toContain('none.db');
  });

  test('two processes migrating one SQLite file apply each migration once', async () => {
    const root = project({
      '1-runs.ts': tableMigration('runs'),
      '2-slow.ts':
        'export async function up(sql) { await Bun.sleep(300); await sql`insert into runs values (1)`; }',
    });
    const db = join(root, 'dev.db');
    const args = ['migrate', '--url', `sqlite://${db}`];
    const [a, b] = await Promise.all([spawnCli(args, root), spawnCli(args, root)]);

    expect([a.code, b.code]).toEqual([0, 0]);
    expect(await query(db, 'select count(*) as n from runs')).toEqual([{ n: 1 }]);
    expect(await query(db, 'select name from bunavel_migrations order by name')).toEqual([
      { name: '1-runs' },
      { name: '2-slow' },
    ]);
  });
});

describe('absoluteSqliteUrl', () => {
  test('relative SQLite paths only', () => {
    const at = (url: string) => absoluteSqliteUrl(url, '/work/app');

    expect(at('sqlite://dev.db')).toBe('sqlite:///work/app/dev.db');
    expect(at('sqlite:./data/dev.db?mode=ro')).toBe('sqlite:/work/app/data/dev.db?mode=ro');
    expect(at('file:dev.db')).toBe('file:/work/app/dev.db');
    expect(at('sqlite:///abs/dev.db')).toBe('sqlite:///abs/dev.db');
    expect(at('file:///abs/dev.db')).toBe('file:///abs/dev.db');
    expect(at('sqlite://:memory:')).toBe('sqlite://:memory:');
    expect(at('postgres://u@h/db')).toBe('postgres://u@h/db');
  });
});
