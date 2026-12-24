import type { SQL } from 'bun';
import { basename } from 'node:path';
import type { NamedMigration } from '../interfaces/named-migration.interface';
import { MIGRATION_EXTENSION, MIGRATION_FILES, NOT_A_MIGRATION } from '../migrations.constants';
import type { SqlMigrationText } from '../interfaces/sql-migration-text.interface';
import { MigrationError } from '../migration-error';
import { byName } from './by-name';
import { checkUniqueNames } from './check-unique-names';
import { listFiles } from './list-files';
import { migrationOf } from './migration-of';
import { parseSqlMigration } from './parse-sql-migration';

/** Runs a `.sql` section: several statements in one string, sent without parameters. */
const runText =
  (text: string) =>
  async (sql: SQL): Promise<void> => {
    if (text !== '') await sql.unsafe(text);
  };

/** `error` with the file's name in front, so a load error says which file. */
const inFile = (file: string, error: unknown): Error =>
  new Error(`${basename(file)}: ${(error as Error)?.message ?? String(error)}`, { cause: error });

async function load(file: string): Promise<NamedMigration> {
  const name = basename(file).replace(MIGRATION_EXTENSION, '');

  if (file.endsWith('.sql')) {
    let parsed: SqlMigrationText;

    try {
      parsed = parseSqlMigration(await Bun.file(file).text());
    } catch (error) {
      throw new MigrationError(name, 'load', inFile(file, error));
    }

    const { up, down, transaction } = parsed;

    return {
      name,
      up: runText(up),
      down: down === undefined ? undefined : runText(down),
      transaction,
    };
  }

  try {
    return { name, ...migrationOf((await import(file)) as Record<string, unknown>) };
  } catch (error) {
    throw new MigrationError(name, 'load', inFile(file, error));
  }
}

/** The migrations in `directory`, loaded, in name order. Two files of one name fail. */
export async function loadMigrations(directory: string): Promise<NamedMigration[]> {
  const files = (await listFiles(directory, MIGRATION_FILES)).filter(
    (f) => !NOT_A_MIGRATION.test(basename(f)),
  );
  const migrations: NamedMigration[] = [];

  for (const file of files) migrations.push(await load(file));

  // By name, not file name: `1-users.ts` runs before `1-users-base.ts`, as rollback undoes them.
  migrations.sort((a, b) => byName(a.name, b.name));

  checkUniqueNames(
    migrations.map((m) => m.name),
    'migration',
  );

  return migrations;
}
