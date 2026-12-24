import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import { SQL } from 'bun';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Bunavel, Injectable, Module } from 'bunavel';
import { runSeeders, type NamedSeeder } from 'bunavel/sql/migrations';
import { tempDir } from './fixtures/cli-harness';

/* runSeeders(): which seeders run and in what order, the app they get, and their errors. */
const { dir, cleanup } = tempDir('bunavel-seeders-');
const clients: SQL[] = [];

afterAll(cleanup);

afterEach(async () => {
  while (clients.length) await clients.pop()!.close();
});

const open = () => {
  const sql = new SQL(':memory:');

  clients.push(sql);

  return sql;
};

const logging = (names: string[], log: string[]): NamedSeeder[] =>
  names.map((name) => ({ name, seed: (_sql, context) => void log.push(context.name) }));

describe('runSeeders', () => {
  test('every seed file in name order; seed or default exports; other files ignored', async () => {
    const path = join(dir, 'files');

    mkdirSync(path);
    writeFileSync(
      join(path, '02-posts.seeder.ts'),
      'export default (sql) => sql`insert into log values (${"posts"})`;',
    );
    writeFileSync(
      join(path, '01-users.seeder.ts'),
      'export const seed = (sql, ctx) => sql`insert into log values (${ctx.name})`;',
    );
    writeFileSync(join(path, 'helpers.ts'), 'throw new Error("not a seeder");');

    const sql = open();

    await sql`create table log (name text)`;
    expect(await runSeeders(sql, { directory: path })).toEqual(['01-users', '02-posts']);
    expect(await sql`select name from log`).toEqual([{ name: '01-users' }, { name: 'posts' }]);
  });

  test('a folder of seeders runs in name order, not file-name order', async () => {
    const path = join(dir, 'by-name');

    mkdirSync(path);

    // As file names, 1-users-base.seeder.ts sorts first ('-' < '.'); as names, 1-users does.
    for (const name of ['1-users-base', '1-users'])
      writeFileSync(join(path, `${name}.seeder.ts`), 'export const seed = () => {};');

    expect(await runSeeders(open(), { directory: path })).toEqual(['1-users', '1-users-base']);
  });

  test('only: the order given, with or without the leading number', async () => {
    const log: string[] = [];
    const seeders = logging(['01-roles', '02-users', '10-posts'], log);
    const ran = await runSeeders(open(), { seeders, only: ['posts', '01-roles'] });

    expect(ran).toEqual(['10-posts', '01-roles']);
    expect(log).toEqual(['10-posts', '01-roles']);
  });

  test('an unknown or ambiguous name fails before any seeder runs', async () => {
    const log: string[] = [];
    const seeders = logging(['01-users', '02-users', '03-posts'], log);

    await expect(runSeeders(open(), { seeders, only: ['posts', 'nope'] })).rejects.toThrow(
      'No seeder named "nope" (seeders: 01-users, 02-users, 03-posts).',
    );
    await expect(runSeeders(open(), { seeders, only: ['users'] })).rejects.toThrow(
      '"users" matches several seeders (01-users, 02-users)',
    );
    expect(log).toEqual([]);
  });

  test('context.get() reads the app; without an app it says so', async () => {
    @Injectable()
    class Greeter {
      hi = () => 'hi';
    }

    @Module({ providers: [Greeter] })
    class AppModule {}

    await using app = await Bunavel.createApplicationContext(AppModule, { logger: false });
    const got: string[] = [];
    const seeders: NamedSeeder[] = [
      { name: 'greet', seed: (_sql, { get }) => void got.push(get(Greeter).hi()) },
    ];

    await runSeeders(open(), { seeders, app });
    expect(got).toEqual(['hi']);
    await expect(runSeeders(open(), { seeders })).rejects.toThrow(
      'Seeder greet failed: Seeder greet: no app to get providers from',
    );
  });

  test('a failing seeder stops the run, naming it', async () => {
    const log: string[] = [];
    const seeders: NamedSeeder[] = [
      ...logging(['1-a'], log),
      {
        name: '2-b',
        seed: () => {
          throw new Error('bad row');
        },
      },
      ...logging(['3-c'], log),
    ];

    await expect(runSeeders(open(), { seeders })).rejects.toThrow('Seeder 2-b failed: bad row');
    expect(log).toEqual(['1-a']);
  });

  test('give a folder or a list', async () => {
    await expect(runSeeders(open(), {})).rejects.toThrow('give either directory or seeders');
    expect(await runSeeders(open(), { directory: join(dir, 'missing') })).toEqual([]);
  });
});
