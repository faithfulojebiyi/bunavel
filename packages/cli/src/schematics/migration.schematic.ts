import { join } from 'node:path';
import type { Schematic } from '../interfaces/schematic.interface';
import { databasePath } from '../utils/database-path';
import { CliError } from '../utils/logger';
import { migrationStamp } from '../utils/migration-stamp';

export const migrationSchematic: Schematic = {
  name: 'migration',
  aliases: ['mig'],
  description: 'A timestamped migration with up() and down() for bunavel migrate',
  folder: false,
  defaultPath: (config) => databasePath(config, 'migrations'),
  run(ctx) {
    if (ctx.names.dirs.length > 0)
      throw new CliError(
        'A migration name has no folders (bunavel migrate reads one folder): use --path.',
      );

    const { kebab } = ctx.names;
    const file = `${migrationStamp(new Date())}-${kebab}`;

    ctx.tree.create(join(ctx.dir, `${file}.ts`), migrationSource(kebab));

    return { notes: [`Apply it with: bunavel migrate`] };
  },
};

/**
 * The new file: `create-<x>` (and `create-<x>-table`) scaffolds a `<x>` table; any other name an
 * empty up() and down() to fill in.
 */
function migrationSource(kebab: string): string {
  const created = /^create-(.+?)(-table)?$/.exec(kebab)?.[1];

  if (!created)
    return `import type { SQL } from 'bun';

/** Runs in a transaction, with the row that records it. */
export async function up(sql: SQL) {
  // await sql\`alter table users add column email text\`;
}

/** Undoes up(), for bunavel migrate rollback. Leave it out if the change can't be undone. */
export async function down(sql: SQL) {
  // await sql\`alter table users drop column email\`;
}
`;

  const table = created.replaceAll('-', '_');

  return `import type { SQL } from 'bun';

/** Runs in a transaction, with the row that records it. */
export async function up(sql: SQL) {
  await sql\`
    create table ${table} (
      id integer primary key,
      created_at timestamp not null default current_timestamp
    )
  \`;
}

/** Undoes up(), for bunavel migrate rollback. */
export async function down(sql: SQL) {
  await sql\`drop table ${table}\`;
}
`;
}
