import { basename } from 'node:path';
import type { NamedSeeder } from '../interfaces/named-seeder.interface';
import type { Seeder } from '../interfaces/seeder.interface';
import { SEEDER_FILES, SEEDER_SUFFIX } from '../migrations.constants';
import { byName } from './by-name';
import { checkUniqueNames } from './check-unique-names';
import { listFiles } from './list-files';

/** The function a seed file exports: `seed`, else the default export. */
function seederOf(exports: Record<string, unknown>): Seeder {
  const seed = typeof exports.seed === 'function' ? exports.seed : exports.default;

  if (typeof seed !== 'function') throw new Error('export a seed(sql, context) function');

  return seed as Seeder;
}

/** The seeders in `directory`, loaded, in name order (as seeders given in code run). */
export async function loadSeeders(directory: string): Promise<NamedSeeder[]> {
  const seeders: NamedSeeder[] = [];

  for (const file of await listFiles(directory, SEEDER_FILES)) {
    const name = basename(file).replace(SEEDER_SUFFIX, '');

    try {
      seeders.push({ name, seed: seederOf((await import(file)) as Record<string, unknown>) });
    } catch (error) {
      throw new Error(`Seeder ${basename(file)}: ${(error as Error).message}`, { cause: error });
    }
  }

  seeders.sort((a, b) => byName(a.name, b.name));
  checkUniqueNames(
    seeders.map((s) => s.name),
    'seeder',
  );

  return seeders;
}
