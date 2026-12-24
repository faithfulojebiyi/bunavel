import { join } from 'node:path';
import type { Schematic } from '../interfaces/schematic.interface';
import { databasePath } from '../utils/database-path';
import { CliError } from '../utils/logger';

export const seederSchematic: Schematic = {
  name: 'seeder',
  aliases: [],
  description: 'A seed file for bunavel seed, with the booted app for its providers',
  folder: false,
  defaultPath: (config) => databasePath(config, 'seeders'),
  run(ctx) {
    if (ctx.names.dirs.length > 0)
      throw new CliError(
        'A seeder name has no folders (bunavel seed reads one folder): use --path.',
      );

    const { kebab } = ctx.names;
    const table = kebab.replaceAll('-', '_');

    ctx.tree.create(
      join(ctx.dir, `${kebab}.seeder.ts`),
      `import type { SQL } from 'bun';
import type { SeederContext } from 'bunavel/sql/migrations';

/**
 * Runs with bunavel seed (or bunavel seed ${kebab}). context.get() returns the booted app's
 * providers: const users = context.get(UsersService).
 */
export async function seed(sql: SQL, context: SeederContext) {
  await sql.begin(async (tx) => {
    await tx\`insert into ${table} \${tx([{ id: 1 }, { id: 2 }])}\`;
  });
}
`,
    );

    return {
      notes: ['Seeders run in name order: start the name with a number (01-roles) to order them.'],
    };
  },
};
