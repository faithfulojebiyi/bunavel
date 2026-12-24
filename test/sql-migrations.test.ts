import { describe, expect, test } from 'bun:test';
import type { SQL } from 'bun';
import { MigrationError, Migrator, type NamedMigration } from 'bunavel/sql/migrations';
import {
  createTable,
  logged,
  migrationsSandbox,
  rows,
  tables,
} from './fixtures/migrations-harness';

/*
 * bunavel/sql/migrations on SQLite: which migrations a run applies and in what order, batches,
 * rollbacks, a failing migration and status. The files it reads: sql-migrations-files.test.ts.
 */
const { open, folder, file } = migrationsSandbox('bunavel-migrations-');

describe('Migrator.up', () => {
  test('applies files in name order as one batch, and nothing the second time', async () => {
    const sql = open();
    const directory = folder({
      '20260102000000-b.ts': createTable('b'),
      '20260101000000-a.ts': createTable('a'),
      '20260103000000-c.sql': 'create table c (id integer primary key);',
      'helpers.d.ts': 'export {};',
      'a.spec.ts': 'throw new Error("never imported");',
    });
    const migrator = new Migrator(sql, { directory });
    const first = await migrator.up();

    expect(first).toEqual({
      names: ['20260101000000-a', '20260102000000-b', '20260103000000-c'],
      batch: 1,
    });
    expect(await tables(sql)).toEqual(['a', 'b', 'c']);
    expect(await migrator.up()).toEqual({ names: [], batch: 0 });
  });

  test('each run is the next batch; a migration added before the latest still runs', async () => {
    const sql = open();
    const log: string[] = [];
    const all = logged(['1-a', '3-c', '2-b', '4-d'], log);

    await new Migrator(sql, { migrations: all.slice(0, 2) }).up();
    const second = await new Migrator(sql, { migrations: all }).up();

    expect(second).toEqual({ names: ['2-b', '4-d'], batch: 2 });
    expect(log).toEqual(['up 1-a', 'up 3-c', 'up 2-b', 'up 4-d']);
    expect(await rows(sql)).toEqual([
      { name: '1-a', batch: 1 },
      { name: '3-c', batch: 1 },
      { name: '2-b', batch: 2 },
      { name: '4-d', batch: 2 },
    ]);
  });

  test('a failing migration rolls back alone; the ones before it stay applied', async () => {
    const sql = open();
    const migrations: NamedMigration[] = [
      { name: '1-ok', up: (tx) => tx`create table ok (id integer)` },
      {
        name: '2-bad',
        up: async (tx) => {
          await tx`create table half (id integer)`;
          await tx`insert into nowhere values (1)`;
        },
      },
      { name: '3-never', up: (tx) => tx`create table never (id integer)` },
    ];
    const migrator = new Migrator(sql, { migrations });
    const error = await migrator.up().catch((e: unknown) => e);

    expect(error).toBeInstanceOf(MigrationError);
    expect((error as MigrationError).migration).toBe('2-bad');
    expect((error as Error).message).toContain('Migration 2-bad failed: ');
    expect(await tables(sql)).toEqual(['ok']);
    expect(await rows(sql)).toEqual([{ name: '1-ok', batch: 1 }]);

    // Fixed, the run goes on from the failed one, as the next batch.
    const fixed = { ...migrations[1]!, up: (tx: SQL) => tx`create table half (id integer)` };

    expect(
      await new Migrator(sql, { migrations: [migrations[0]!, fixed, migrations[2]!] }).up(),
    ).toEqual({ names: ['2-bad', '3-never'], batch: 2 });
  });

  test('transaction: false runs outside a transaction (pragmas SQLite ignores inside one)', async () => {
    const sql = open(`sqlite://${file('fk.db')}`);
    const seen: unknown[] = [];

    const read = async (tx: SQL) => {
      await tx`pragma foreign_keys = on`;
      seen.push((await tx<Array<{ foreign_keys: number }>>`pragma foreign_keys`)[0]?.foreign_keys);
    };

    await new Migrator(sql, {
      migrations: [
        { name: '1-in', up: read },
        { name: '2-out', up: read, transaction: false },
      ],
    }).up();

    expect(seen).toEqual([0, 1]);
  });
});

describe('Migrator.rollback and reset', () => {
  test('rollback undoes the last batch, newest first; steps undoes that many', async () => {
    const sql = open();
    const log: string[] = [];
    const all = logged(['1-a', '2-b', '3-c', '4-d'], log);

    await new Migrator(sql, { migrations: all.slice(0, 2) }).up();
    const migrator = new Migrator(sql, { migrations: all });

    await migrator.up();
    log.length = 0;

    expect(await migrator.rollback()).toEqual({ names: ['4-d', '3-c'], batch: 2 });
    expect(log).toEqual(['down 4-d', 'down 3-c']);
    expect(await migrator.up()).toEqual({ names: ['3-c', '4-d'], batch: 2 });
    expect(await migrator.rollback({ steps: 3 })).toEqual({
      names: ['4-d', '3-c', '2-b'],
      batch: 2,
    });
    expect(await rows(sql)).toEqual([{ name: '1-a', batch: 1 }]);
    expect(await migrator.rollback()).toEqual({ names: ['1-a'], batch: 1 });
    expect(await migrator.rollback()).toEqual({ names: [], batch: 0 });
    await expect(migrator.rollback({ steps: 0 })).rejects.toThrow('steps must be a whole number');
  });

  test('rollback order is up() order (code units), whatever case the names use', async () => {
    const sql = open();
    const log: string[] = [];
    // Code-unit order: '1-B' < '1-C' < '1-a' (a case-insensitive sort would put 1-a first).
    const migrator = new Migrator(sql, { migrations: logged(['1-a', '1-C', '1-B'], log) });

    await migrator.up();
    expect(log).toEqual(['up 1-B', 'up 1-C', 'up 1-a']);
    expect((await migrator.rollback({ steps: 1 })).names).toEqual(['1-a']);
    expect((await migrator.rollback()).names).toEqual(['1-C', '1-B']);
  });

  test('a failing down() stops there: the ones before it stay rolled back', async () => {
    const sql = open();
    const migrations: NamedMigration[] = [
      { name: '1-a', up: () => {}, down: () => {} },
      {
        name: '2-b',
        up: () => {},
        down: () => {
          throw new Error('cannot');
        },
      },
      { name: '3-c', up: () => {}, down: () => {} },
    ];
    const migrator = new Migrator(sql, { migrations });

    await migrator.up();
    await expect(migrator.rollback()).rejects.toThrow('Migration 2-b failed to roll back: cannot');
    expect((await rows(sql)).map((r) => r.name)).toEqual(['1-a', '2-b']);
  });

  test('a recorded migration whose file is gone: missing in status, refused by rollback', async () => {
    const sql = open();

    await new Migrator(sql, { migrations: [{ name: '1-gone', up: () => {} }] }).up();
    const migrator = new Migrator(sql, { migrations: [{ name: '2-new', up: () => {} }] });

    expect((await migrator.status()).map((s) => [s.name, s.status, s.batch])).toEqual([
      ['1-gone', 'missing', 1],
      ['2-new', 'pending', undefined],
    ]);
    await expect(migrator.rollback()).rejects.toThrow("Can't roll back 1-gone (not found)");
  });

  test('reset undoes everything, and is refused in production unless forced', async () => {
    const sql = open();
    const log: string[] = [];
    const all = logged(['1-a', '2-b'], log);
    const migrator = new Migrator(sql, { migrations: all });

    await migrator.up();

    for (const name of ['NODE_ENV', 'BUN_ENV'] as const) {
      const previous = process.env[name];

      process.env[name] = 'production';

      try {
        await expect(migrator.reset()).rejects.toThrow('NODE_ENV or BUN_ENV is production');
        expect(await rows(sql)).toHaveLength(2);
      } finally {
        if (previous === undefined) delete process.env[name];
        else process.env[name] = previous;
      }
    }

    process.env.BUN_ENV = 'production';

    try {
      expect((await migrator.reset({ force: true })).names).toEqual(['2-b', '1-a']);
    } finally {
      delete process.env.BUN_ENV;
    }

    await migrator.up();
    expect((await migrator.reset()).names).toEqual(['2-b', '1-a']);
    expect(await rows(sql)).toEqual([]);
  });
});

describe('Migrator.status', () => {
  test('applied with batch and time, then pending, in name order; reads only', async () => {
    const sql = open();
    const migrations: NamedMigration[] = [
      { name: '1-a', up: () => {} },
      { name: '2-b', up: () => {} },
    ];
    const before = Date.now();

    // No table yet: status doesn't create it.
    expect((await new Migrator(sql, { migrations }).status()).map((s) => s.status)).toEqual([
      'pending',
      'pending',
    ]);
    expect(await sql`select name from sqlite_master where name = 'bunavel_migrations'`).toEqual([]);

    await new Migrator(sql, { migrations: migrations.slice(0, 1) }).up();
    const [a, b] = await new Migrator(sql, { migrations }).status();

    expect(a).toMatchObject({ name: '1-a', status: 'applied', batch: 1 });
    expect(a!.appliedAt!.getTime()).toBeGreaterThanOrEqual(before);
    expect(b).toEqual({ name: '2-b', status: 'pending' });
  });

  test('a custom table', async () => {
    const sql = open();

    await new Migrator(sql, {
      migrations: [{ name: '1', up: () => {} }],
      table: 'schema_log',
    }).up();
    expect(await sql`select name, batch from schema_log`).toEqual([{ name: '1', batch: 1 }]);
  });
});
