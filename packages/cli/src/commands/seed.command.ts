import { join, relative } from 'node:path';
import { loadConfig } from '../config/load-config';
import { resolveProject } from '../config/resolve-project';
import type { Command } from '../interfaces/command.interface';
import type { ResolvedProject } from '../interfaces/config.interface';
import type { SeedPayload } from '../interfaces/seed-payload.interface';
import { absoluteSqliteUrl } from '../utils/absolute-sqlite-url';
import { databaseDir } from '../utils/database-dir';
import { childEnv } from '../utils/env';
import { envFiles } from '../utils/env-files';
import { c, CliError, log } from '../utils/logger';
import { moduleTarget } from '../utils/module-target';
import { runAttached } from '../utils/process';
import { COMMAND_HEADERS } from './command.registry';

/** Boots the app (unless --no-app) and runs the seeders (see the file). */
const RUNNER = join(import.meta.dir, '..', 'runners', 'seed.runner.ts');

/** The root module file, or undefined when the app has none and none was asked for. */
function appModule(project: ResolvedProject, cwd: string, given?: string): string | undefined {
  try {
    return moduleTarget(project, cwd, given);
  } catch (error) {
    if (given !== undefined || !(error instanceof CliError)) throw error;

    return undefined;
  }
}

export const seedCommand: Command = {
  ...COMMAND_HEADERS.seed,
  description:
    'Run the seeders of an app (bunavel/sql/migrations): every *.seeder.ts file in ' +
    'database/seeders under the source root (database.seeders in the config), in file-name ' +
    'order, or only those named, in the order given. A name matches with or without its ' +
    'leading number (roles runs 01-roles.seeder.ts). The app is booted without a server ' +
    'first, so seeders can get() its providers, and its onApplicationBootstrap work (schedules, ' +
    "queue workers, outbox relays) runs until the seeders end. The seeders' sql is the app's " +
    'SqlModule connection, else $DATABASE_URL; with --url it is that database, while the ' +
    "app's services keep their own connection.",
  arguments: [
    {
      name: 'names',
      description: 'Seeders to run (default: all)',
      variadic: true,
      complete: 'none',
    },
  ],
  options: {
    url: {
      type: 'string',
      description: 'Database URL: postgres://, mysql://, mariadb:// or sqlite://',
      default: "the app's Sql connection, else $DATABASE_URL",
      valueName: 'url',
      complete: 'none',
    },
    app: {
      type: 'boolean',
      negatable: true,
      description: 'Boot the app so seeders can use its providers (default true)',
    },
    module: {
      type: 'string',
      valueName: 'file',
      description: 'The file exporting the root module',
      default: 'app.module.ts next to the entry file',
      complete: 'file',
    },
    dir: {
      type: 'string',
      description: 'Seeders folder, relative to the current folder',
      default: 'database/seeders under the source root',
      valueName: 'dir',
      complete: 'dir',
    },
    project: {
      type: 'string',
      short: 'p',
      valueName: 'name',
      description: 'App to seed, in a monorepo (default: defaultProject, or the only app)',
      complete: 'app',
    },
    'env-file': {
      type: 'string',
      multiple: true,
      valueName: 'file',
      description: 'Load this env file instead of .env, relative to the current folder',
      complete: 'file',
    },
    config: {
      type: 'string',
      short: 'c',
      valueName: 'file',
      description: 'Config file (default: bunavel.config.ts or bunavel.json, searched upward)',
      complete: 'file',
    },
  },
  examples: [
    { command: 'bunavel seed', description: 'Run every seeder, with the app booted' },
    { command: 'bunavel seed roles users', description: 'Run two of them, in that order' },
    { command: 'bunavel seed --no-app --url sqlite://dev.db', description: 'Without the app' },
    { command: 'bunavel g seeder users', description: 'Write a new seed file' },
  ],
  async run({ positionals, values, cwd }) {
    const loaded = await loadConfig(cwd, values.config as string | undefined);
    const project = resolveProject(loaded, values.project as string | undefined);
    const dir = databaseDir(
      loaded.config,
      project,
      'seeders',
      cwd,
      values.dir as string | undefined,
    );
    const withApp = values.app !== false;

    if (!withApp && values.module !== undefined)
      throw new CliError('--module boots the app: leave out --no-app.');

    const module = withApp
      ? appModule(project, cwd, values.module as string | undefined)
      : undefined;
    const files = envFiles(values['env-file'] as string[] | undefined, cwd, loaded) ?? [];
    const payload: SeedPayload = { dir, only: positionals, module: module ?? null };
    const args = [...files.map((f) => `--env-file=${f}`), RUNNER, JSON.stringify(payload)];

    log.info(
      c.dim(
        `Seeding ${project.name} from ${relative(cwd, dir) || '.'}` +
          (module ? ` (app: ${relative(loaded.root, module)})` : ' (no app)'),
      ),
    );
    // As routes: the child loads its .env files itself. The URL goes by env, never argv.
    const env = childEnv(cwd, process.env, process.execArgv, log.warn);

    // The runner works in the workspace root: a relative SQLite path is the user's, from here.
    if (values.url !== undefined)
      env.BUNAVEL_SEED_URL = absoluteSqliteUrl(values.url as string, cwd);
    else delete env.BUNAVEL_SEED_URL;

    return runAttached([process.execPath, ...args], { cwd: loaded.root, env });
  },
};
