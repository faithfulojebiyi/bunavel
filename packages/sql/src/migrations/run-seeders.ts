import type { SQL } from 'bun';
import type { Token } from '@bunavel/core';
import type { SeedOptions } from './interfaces/seed-options.interface';
import type { SeederContext } from './interfaces/seeder-context.interface';
import type { NamedSeeder } from './interfaces/named-seeder.interface';
import { byName } from './utils/by-name';
import { checkUniqueNames } from './utils/check-unique-names';
import { loadSeeders } from './utils/load-seeders';
import { seederMatches } from './utils/seeder-matches';

/** The seeders `only` names, in its order; each name must match exactly one. */
function choose(all: readonly NamedSeeder[], only: readonly string[]): NamedSeeder[] {
  return only.map((wanted) => {
    const matches = all.filter((s) => seederMatches(s.name, wanted));

    if (matches.length === 1) return matches[0]!;

    const known = all.map((s) => s.name).join(', ') || 'none';

    throw new Error(
      matches.length === 0
        ? `No seeder named "${wanted}" (seeders: ${known}).`
        : `"${wanted}" matches several seeders (${matches.map((s) => s.name).join(', ')}): give the full name.`,
    );
  });
}

/**
 * Run seeders on `sql`: every one, in name order, or those `only` names, in its order. Each gets
 * `sql` and a context with the booted app (when given) to `get()` providers from. Seeders run
 * outside a transaction: open one with `sql.begin()` where it matters. Resolves the names run.
 */
export async function runSeeders(sql: SQL, options: SeedOptions): Promise<string[]> {
  if ((options.directory === undefined) === (options.seeders === undefined))
    throw new Error('runSeeders: give either directory or seeders');

  let all: NamedSeeder[];

  if (options.seeders) {
    all = [...options.seeders].sort((a, b) => byName(a.name, b.name));
    checkUniqueNames(
      all.map((s) => s.name),
      'seeder',
    );
  } else all = await loadSeeders(options.directory!);

  const chosen = options.only && options.only.length > 0 ? choose(all, options.only) : all;
  const { app } = options;
  const ran: string[] = [];

  for (const { name, seed } of chosen) {
    const context: SeederContext = {
      name,
      app,
      get<T>(token: Token<T>): T {
        if (!app)
          throw new Error(
            `Seeder ${name}: no app to get providers from (bunavel seed boots it unless --no-app is given)`,
          );

        return app.get(token);
      },
    };
    const started = performance.now();

    try {
      await seed(sql, context);
    } catch (error) {
      throw new Error(`Seeder ${name} failed: ${(error as Error)?.message ?? String(error)}`, {
        cause: error,
      });
    }

    options.onSeeded?.(name, performance.now() - started);
    ran.push(name);
  }

  return ran;
}
