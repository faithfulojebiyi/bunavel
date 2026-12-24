import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { MigrationError, Migrator } from 'bunavel/sql/migrations';
import { createTable, migrationsSandbox, tables } from './fixtures/migrations-harness';

/*
 * The files bunavel/sql/migrations reads, on SQLite: .ts and .sql migrations, the .sql markers
 * and directive, files that aren't migrations, and bad files.
 */
const { dir, open, folder, file } = migrationsSandbox('bunavel-migration-files-');

describe('.sql migrations', () => {
  test('-- up and -- down sections; several statements each; a file without them is all up', async () => {
    const sql = open();
    const directory = folder({
      '1-users.sql': [
        '-- a comment before the sections',
        '-- up',
        'create table users (id integer primary key);',
        'create index users_id on users (id);',
        '-- down\r',
        'drop index users_id;',
        'drop table users;',
      ].join('\n'),
      '2-only-up.sql': 'create table logs (id integer);\ninsert into logs values (1);',
    });
    const migrator = new Migrator(sql, { directory });

    await migrator.up();
    expect(await tables(sql)).toEqual(['logs', 'users']);
    // 2-only-up has no -- down section: the batch can't be rolled back, and nothing is.
    await expect(migrator.rollback()).rejects.toThrow("Can't roll back 2-only-up (no down())");
    expect(await tables(sql)).toEqual(['logs', 'users']);
  });

  test('markers count only as whole lowercase lines from the first column', async () => {
    const sql = open();
    const directory = folder({
      '1-strict.sql': [
        '-- up',
        'create table notes (body text);',
        'create trigger notes_trim after insert on notes begin',
        '  -- Up: an indented comment with more text, not a marker',
        '  update notes set body = trim(body) where rowid = new.rowid;',
        'end;',
        "insert into notes values ('  a -- down  ');",
        '-- Down: a comment with more text',
        '-- down',
        'drop table notes;',
      ].join('\n'),
    });
    const migrator = new Migrator(sql, { directory });

    expect((await migrator.up()).names).toEqual(['1-strict']);
    expect(await sql`select body from notes`).toEqual([{ body: 'a -- down' }]);
    await migrator.rollback();
    expect(await tables(sql)).toEqual([]);
  });

  test('a line that is almost a marker fails before anything runs, naming it', async () => {
    const near: Array<[string, string]> = [
      ['-- DOWN', 'down'],
      ['-- Down', 'down'],
      ['--down', 'down'],
      ['  -- down', 'down'],
      ['\t-- down\t', 'down'],
      ['-- UP', 'up'],
      [' --  up', 'up'],
    ];

    for (const [spelling, exact] of near) {
      const sql = open();
      const lines =
        exact === 'down'
          ? ['-- up', 'create table t (id integer);', spelling, 'drop table t;']
          : ['create table t (id integer);', spelling, 'select 1;'];
      const directory = folder({ '1-near.sql': lines.join('\n') });
      const error = await new Migrator(sql, { directory }).up().catch((e: unknown) => e);

      expect(error).toBeInstanceOf(MigrationError);
      expect((error as MigrationError).direction).toBe('load');
      expect((error as MigrationError).migration).toBe('1-near');
      expect((error as Error).message).toContain(
        `Migration 1-near can't be read: 1-near.sql: line ${exact === 'down' ? 3 : 2} (${JSON.stringify(spelling)}) looks like a section marker: write it exactly "-- ${exact}"`,
      );
      // Nothing ran: no table, and not even the migrations table.
      expect(await sql`select name from sqlite_master`).toEqual([]);
    }
  });

  test('-- transaction: false in the header runs the file outside a transaction', async () => {
    const sql = open(`sqlite://${file('no-tx.db')}`);
    const directory = folder({
      '1-pragma.sql': [
        '-- a comment',
        '-- transaction: false',
        '-- up',
        'pragma foreign_keys = on;',
      ].join('\n'),
      '2-in.sql': ['-- up', 'pragma foreign_keys = off;'].join('\n'),
      '3-bare.sql': ['-- transaction: false', '', 'select 1;'].join('\n'),
    });
    const loaded = await new Migrator(sql, { directory }).migrations();

    expect(loaded.map((m) => m.transaction)).toEqual([false, true, false]);
    await new Migrator(sql, { directory }).up();
    // On in 1 (outside a transaction it takes effect); 2's off was ignored inside one.
    expect(await sql`pragma foreign_keys`).toEqual([{ foreign_keys: 1 }]);
  });

  test('a near-miss directive fails; true is the default; other transaction: comments are comments', async () => {
    for (const spelling of [
      '-- transaction:false',
      '-- Transaction: false',
      '  -- transaction: false',
      '--transaction: off',
      '-- TRANSACTION: NO',
    ]) {
      const directory = folder({ '1-x.sql': `${spelling}\n-- up\nselect 1;` });

      await expect(new Migrator(open(), { directory }).up()).rejects.toThrow(
        `line 1 (${JSON.stringify(spelling)}) looks like a directive: write it exactly "-- transaction: false"`,
      );
    }

    const truthy = folder({ '1-x.sql': '-- transaction: true\n-- up\nselect 1;' });

    await expect(new Migrator(open(), { directory: truthy }).up()).rejects.toThrow(
      'line 1 ("-- transaction: true"): a transaction is the default; remove the line',
    );

    const comment = folder({
      '1-x.sql': '-- Transaction: wraps the backfill\n-- up\n-- transaction: see above\nselect 1;',
    });

    expect((await new Migrator(open(), { directory: comment }).migrations())[0]!.transaction).toBe(
      true,
    );
  });

  test('block comments are header too; the directive anywhere else fails, naming the line', async () => {
    const directory = folder({
      '1-licence.sql': [
        '/* Licence: MIT',
        '   -- not a statement */',
        '/* one line */ -- and a comment',
        '-- transaction: false',
        '-- up',
        'select 1;',
      ].join('\n'),
      '2-bare.sql': ['/*', ' * header', ' */', '-- transaction: false', 'select 1;'].join('\n'),
      // Commented out inside a block comment: the migration keeps its transaction.
      '3-commented.sql': ['/*', '-- transaction: false', '*/', '-- up', 'select 1;'].join('\n'),
    });

    expect(
      (await new Migrator(open(), { directory }).migrations()).map((m) => m.transaction),
    ).toEqual([false, false, true]);

    const misplaced: Array<[string, number]> = [
      ['-- up\n-- transaction: false\nselect 1;', 2],
      ['/* x */ select 1;\n-- transaction: false', 2],
      ["-- up\ninsert into s values ('a\n-- transaction: false\nb');", 3],
      ['-- up\nselect 1;\n-- transaction:false', 3],
    ];

    for (const [text, line] of misplaced) {
      const sql = open();
      const where = folder({ '1-x.sql': text });

      await expect(new Migrator(sql, { directory: where }).up()).rejects.toThrow(
        new RegExp(`line ${line} \\("[^"]*"\\): "-- transaction: false" goes in the header`),
      );
      expect(await sql`select name from sqlite_master`).toEqual([]);
    }

    // A statement before "-- up" is still refused; a multi-line block comment is not one.
    const early = folder({ '1-x.sql': 'select 1;\n-- up\nselect 2;' });

    await expect(new Migrator(open(), { directory: early }).up()).rejects.toThrow(
      'line 2 ("-- up"): statements before the "-- up" line',
    );
  });
});

describe('migration files', () => {
  test('a default export object works as named exports do', async () => {
    const sql = open();
    const directory = folder({
      '1-default.ts': `export default { up: (sql) => sql\`create table d (id integer)\`, down: (sql) => sql\`drop table d\` };`,
    });

    await new Migrator(sql, { directory }).up();
    expect(await tables(sql)).toEqual(['d']);
    await new Migrator(sql, { directory }).rollback();
    expect(await tables(sql)).toEqual([]);
  });

  test('index files, declarations and tests next to migrations are skipped', async () => {
    const sql = open();
    const directory = folder({
      '1-a.ts': createTable('a'),
      'index.ts': "export { up } from './1-a';\nthrow new Error('never imported');",
      'index.mjs': "throw new Error('never imported');",
      'types.d.ts': 'export {};',
      'a.spec.ts': "throw new Error('never imported');",
      'a.test.ts': "throw new Error('never imported');",
    });
    const migrator = new Migrator(sql, { directory });

    expect((await migrator.status()).map((s) => s.name)).toEqual(['1-a']);
    expect((await migrator.up()).names).toEqual(['1-a']);
  });

  test('files run in name order, not file-name order, so rollback undoes them in reverse', async () => {
    const sql = open();
    // As file names, 1-users-base.ts sorts first ('-' < '.'); as names, 1-users does.
    const directory = folder({
      '1-users-base.ts': createTable('users_base'),
      '1-users.ts': createTable('users'),
    });
    const migrator = new Migrator(sql, { directory });

    expect((await migrator.up()).names).toEqual(['1-users', '1-users-base']);
    expect((await migrator.rollback()).names).toEqual(['1-users-base', '1-users']);
  });

  test('bad files and names fail before anything runs', async () => {
    const sql = open();

    await expect(
      new Migrator(sql, { directory: folder({ '1-x.ts': 'export const down = () => {};' }) }).up(),
    ).rejects.toThrow("Migration 1-x can't be read: 1-x.ts: export an up(sql) function");
    await expect(
      new Migrator(sql, {
        directory: folder({ '1-x.ts': createTable('x'), '1-x.sql': 'select 1;' }),
      }).up(),
    ).rejects.toThrow('Two migrations are named "1-x"');
    await expect(
      new Migrator(sql, { directory: folder({ '1-x.sql': '-- down\ndrop table x;' }) }).up(),
    ).rejects.toThrow('a "-- down" section but no "-- up" one');
    expect(await tables(sql)).toEqual([]);
    expect(() => new Migrator(sql, {})).toThrow('give either directory or migrations');
    expect(() => new Migrator(sql, { directory: dir, table: 'a.b' })).toThrow('table must be');
    expect(() => new Migrator(sql, { directory: dir, table: 'x; drop' })).toThrow();
  });

  test('a folder that does not exist has no migrations', async () => {
    const sql = open();
    const migrator = new Migrator(sql, { directory: join(dir, 'nope') });

    expect(await migrator.up()).toEqual({ names: [], batch: 0 });
    expect(await migrator.status()).toEqual([]);
  });
});
