import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import { SQL } from 'bun';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { MigrationError, Migrator, type NamedMigration } from 'bunavel/sql/migrations';
import { tempDir } from './fixtures/cli-harness';

/*
 * bunavel/sql/migrations against real servers (each suite runs when its URL is set):
 *   TEST_PG_URL=postgres://postgres:pw@127.0.0.1:5432/test
 *   TEST_MYSQL_URL=mysql://root:pw@127.0.0.1:3306/test?sslmode=require
 *   TEST_MARIADB_URL=mariadb://root:pw@127.0.0.1:3307/test
 * The lock between concurrent runs, transactions per migration, and MySQL's committed DDL.
 */
const TARGETS = [
  ['Postgres', 'PG', process.env.TEST_PG_URL],
  ['MySQL', 'MYSQL', process.env.TEST_MYSQL_URL],
  ['MariaDB', 'MARIADB', process.env.TEST_MARIADB_URL],
] as const;

for (const [, key, url] of TARGETS)
  if (process.env.TEST_REQUIRE_SERVICES && !url)
    throw new Error(`TEST_${key}_URL is required when TEST_REQUIRE_SERVICES is set`);

const { dir, cleanup } = tempDir('bunavel-migrations-servers-');

afterAll(cleanup);

const run = Bun.randomUUIDv7().replaceAll('-', '').slice(-8);
let seq = 0;
const clients: SQL[] = [];
const drops: Array<{ url: string; tables: string[] }> = [];

afterEach(async () => {
  for (const { url, tables } of drops.splice(0)) {
    const admin = new SQL({ url, max: 1 });

    for (const t of tables) await admin.unsafe(`drop table if exists ${t}`);

    await admin.close();
  }

  while (clients.length) await clients.pop()!.close();
});

for (const [label, , url] of TARGETS) {
  describe.skipIf(!url)(`migrations on ${label}`, () => {
    /** Unique names for one test: the migrations table and the tables its migrations create. */
    const names = (...tables: string[]) => {
      const n = ++seq;
      const out = {
        table: `mig_${run}_${n}`,
        t: Object.fromEntries(tables.map((t) => [t, `m${run}_${n}_${t}`])),
      };

      drops.push({ url: url!, tables: [out.table, ...Object.values(out.t)] });

      return out;
    };

    const open = () => {
      const sql = new SQL(url!);

      clients.push(sql);

      return sql;
    };

    const exists = async (sql: SQL, table: string) => {
      try {
        await sql.unsafe(`select 1 from ${table} where 1 = 0`);

        return true;
      } catch {
        return false;
      }
    };

    test('up, status and rollback, a batch at a time', async () => {
      const sql = open();
      const { table, t } = names('a', 'b');
      const migrations: NamedMigration[] = ['a', 'b'].map((x, i) => ({
        name: `${i + 1}-${x}`,
        up: (tx) => tx.unsafe(`create table ${t[x]} (id integer primary key)`),
        down: (tx) => tx.unsafe(`drop table ${t[x]}`),
      }));

      await new Migrator(sql, { table, migrations: migrations.slice(0, 1) }).up();
      const migrator = new Migrator(sql, { table, migrations });

      expect(await migrator.up()).toEqual({ names: ['2-b'], batch: 2 });
      expect((await migrator.status()).map((s) => [s.name, s.status, s.batch])).toEqual([
        ['1-a', 'applied', 1],
        ['2-b', 'applied', 2],
      ]);
      expect(await migrator.rollback()).toEqual({ names: ['2-b'], batch: 2 });
      expect(await exists(sql, t.b!)).toBe(false);
      expect(await exists(sql, t.a!)).toBe(true);
      expect((await migrator.reset()).names).toEqual(['1-a']);
    });

    test('two runs at once apply each migration once', async () => {
      const { table, t } = names('slow');
      const ran: string[] = [];
      const migrations: NamedMigration[] = [
        {
          name: '1-slow',
          up: async (tx) => {
            ran.push('1-slow');
            await Bun.sleep(200);
            await tx.unsafe(`create table ${t.slow} (id integer)`);
          },
        },
        { name: '2-fast', up: () => void ran.push('2-fast') },
      ];
      const results = await Promise.all([
        new Migrator(open(), { table, migrations }).up(),
        new Migrator(open(), { table, migrations }).up(),
      ]);

      expect(ran).toEqual(['1-slow', '2-fast']);
      expect(results.map((r) => r.names.length).sort()).toEqual([0, 2]);

      const rows = await open().unsafe(`select name, batch from ${table} order by name`);

      expect([...rows]).toEqual([
        { name: '1-slow', batch: 1 },
        { name: '2-fast', batch: 1 },
      ]);
    });

    test('rollback undoes in up() order, not the collation of the names', async () => {
      const sql = open();
      const { table } = names();
      const log: string[] = [];
      // Code-unit order: 1-B, 1-C, 1-a. A case-insensitive collation (MySQL's default) sorts
      // 1-a first.
      const migrations: NamedMigration[] = ['1-a', '1-C', '1-B'].map((name) => ({
        name,
        up: () => void log.push(`up ${name}`),
        down: () => void log.push(`down ${name}`),
      }));
      const migrator = new Migrator(sql, { table, migrations });

      await migrator.up();
      await migrator.rollback({ steps: 1 });
      await migrator.rollback();
      expect(log).toEqual(['up 1-B', 'up 1-C', 'up 1-a', 'down 1-a', 'down 1-C', 'down 1-B']);
    });

    test.skipIf(label !== 'Postgres')(
      'a .sql file with -- transaction: false runs create index concurrently',
      async () => {
        const sql = open();
        const { table, t } = names('items');
        const folder = join(dir, `${table}`);

        mkdirSync(folder);
        writeFileSync(
          join(folder, '1-items.sql'),
          `-- up\ncreate table ${t.items} (id integer);\n-- down\ndrop table ${t.items};`,
        );
        writeFileSync(
          join(folder, '2-index.sql'),
          [
            '-- transaction: false',
            '-- up',
            `create index concurrently ${t.items}_id on ${t.items} (id);`,
            '-- down',
            `drop index concurrently ${t.items}_id;`,
          ].join('\n'),
        );

        const migrator = new Migrator(sql, { table, directory: folder });

        expect((await migrator.up()).names).toEqual(['1-items', '2-index']);
        expect(
          await sql`select indexname from pg_indexes where indexname = ${`${t.items}_id`}`,
        ).toHaveLength(1);
        expect((await migrator.rollback({ steps: 1 })).names).toEqual(['2-index']);

        // Without the line it runs in a transaction, which Postgres refuses.
        writeFileSync(
          join(folder, '2-index.sql'),
          `-- up\ncreate index concurrently ${t.items}_id on ${t.items} (id);`,
        );
        await expect(new Migrator(sql, { table, directory: folder }).up()).rejects.toThrow(
          'cannot run inside a transaction block',
        );
      },
    );

    test('a failing migration is not recorded, and the run stops there', async () => {
      const sql = open();
      const { table, t } = names('ok', 'half');
      const migrations: NamedMigration[] = [
        { name: '1-ok', up: (tx) => tx.unsafe(`create table ${t.ok} (id integer)`) },
        {
          name: '2-bad',
          up: async (tx) => {
            await tx.unsafe(`create table ${t.half} (id integer)`);
            await tx.unsafe(`insert into ${t.ok} values (1)`);
            await tx.unsafe('select * from no_such_table_anywhere');
          },
        },
      ];

      await expect(new Migrator(sql, { table, migrations }).up()).rejects.toBeInstanceOf(
        MigrationError,
      );

      const recorded = await sql.unsafe(`select name from ${table}`);

      expect([...recorded].map((r) => (r as { name: string }).name)).toEqual(['1-ok']);

      if (label === 'Postgres') {
        // Postgres rolls back DDL with the rest.
        expect(await exists(sql, t.half!)).toBe(false);
        expect([...(await sql.unsafe(`select * from ${t.ok}`))]).toEqual([]);
      } else {
        // MySQL commits DDL at once: the table stays, and so does the insert after it.
        expect(await exists(sql, t.half!)).toBe(true);
        expect([...(await sql.unsafe(`select * from ${t.ok}`))]).toHaveLength(1);
      }
    });
  });
}
