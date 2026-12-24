import { join, relative } from 'node:path';
import { loadConfig } from '../config/load-config';
import { resolveProject } from '../config/resolve-project';
import { usageHint, UsageError } from '../help/errors';
import { didYouMean } from '../help/suggest';
import type { Command, CommandInput } from '../interfaces/command.interface';
import type { MigratePayload } from '../interfaces/migrate-payload.interface';
import { absoluteSqliteUrl } from '../utils/absolute-sqlite-url';
import { databaseDir } from '../utils/database-dir';
import { childEnv } from '../utils/env';
import { envFiles } from '../utils/env-files';
import { c, log } from '../utils/logger';
import { runAttached } from '../utils/process';
import { COMMAND_HEADERS } from './command.registry';

/** Imports the migrations and runs the action (see the file). */
const RUNNER = join(import.meta.dir, '..', 'runners', 'migrate.runner.ts');

const ACTIONS = ['up', 'rollback', 'reset', 'status'] as const;

type Action = (typeof ACTIONS)[number];

export const migrateCommand: Command = {
  ...COMMAND_HEADERS.migrate,
  description:
    'Run the migrations of an app that writes SQL with bunavel/sql (bunavel/sql/migrations). ' +
    '"up" (the default) applies the pending ones in name order as one batch, each in a ' +
    'transaction of its own, under a database-wide lock. "rollback" undoes the last batch, ' +
    'or the last --step migrations. "reset" undoes them all, and needs --force when NODE_ENV or BUN_ENV ' +
    'is production. "status" lists them and exits 1 when some are pending, for CI. Migration ' +
    'files are read from database/migrations under the source root (database.migrations in ' +
    "the config), in a process that loads the app's env files, as start does.",
  arguments: [{ name: 'action', description: ACTIONS.join(', '), complete: ACTIONS }],
  options: {
    url: {
      type: 'string',
      description: 'Database URL: postgres://, mysql://, mariadb:// or sqlite://',
      default: '$DATABASE_URL',
      valueName: 'url',
      complete: 'none',
    },
    step: {
      type: 'string',
      description: 'Roll back this many migrations instead of the last batch (rollback)',
      valueName: 'n',
      complete: 'none',
    },
    force: {
      type: 'boolean',
      description: 'Reset even when NODE_ENV or BUN_ENV is production (reset)',
    },
    dir: {
      type: 'string',
      description: 'Migrations folder, relative to the current folder',
      default: 'database/migrations under the source root',
      valueName: 'dir',
      complete: 'dir',
    },
    table: {
      type: 'string',
      description: 'The table recording applied migrations',
      default: 'bunavel_migrations',
      valueName: 'name',
      complete: 'none',
    },
    project: {
      type: 'string',
      short: 'p',
      valueName: 'name',
      description: 'App to migrate, in a monorepo (default: defaultProject, or the only app)',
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
    { command: 'bunavel migrate', description: 'Apply the pending migrations on $DATABASE_URL' },
    { command: 'bunavel migrate status', description: 'List them; exit 1 when some are pending' },
    { command: 'bunavel migrate rollback --step 2', description: 'Undo the last two' },
    { command: 'bunavel g migration create-users', description: 'Write a new migration file' },
  ],
  async run(input) {
    const action = parseAction(input);
    const steps = parseSteps(input, action);
    const { values, cwd } = input;

    if (values.force !== undefined && action !== 'reset')
      throw new UsageError(`--force is for "reset".`, usageHint(migrateCommand));

    const loaded = await loadConfig(cwd, values.config as string | undefined);
    const project = resolveProject(loaded, values.project as string | undefined);
    const dir = databaseDir(
      loaded.config,
      project,
      'migrations',
      cwd,
      values.dir as string | undefined,
    );
    const files = envFiles(values['env-file'] as string[] | undefined, cwd, loaded) ?? [];
    const payload: MigratePayload = {
      action,
      dir,
      table: (values.table as string | undefined) ?? loaded.config.database?.table ?? null,
      steps: steps ?? null,
      force: Boolean(values.force),
    };

    log.info(c.dim(`Migrations of ${project.name} in ${relative(cwd, dir) || '.'}`));
    // As routes: the child loads its .env files itself. The URL goes by env, never argv.
    const env = childEnv(cwd, process.env, process.execArgv, log.warn);

    // The runner works in the workspace root: a relative SQLite path is the user's, from here.
    if (values.url !== undefined)
      env.BUNAVEL_MIGRATE_URL = absoluteSqliteUrl(values.url as string, cwd);
    else delete env.BUNAVEL_MIGRATE_URL;

    return runAttached(
      [process.execPath, ...files.map((f) => `--env-file=${f}`), RUNNER, JSON.stringify(payload)],
      { cwd: loaded.root, env },
    );
  },
};

function parseAction({ positionals }: CommandInput): Action {
  const [given = 'up', extra] = positionals;

  if (extra !== undefined)
    throw new UsageError(`Unexpected argument "${extra}".`, usageHint(migrateCommand));

  if (!(ACTIONS as readonly string[]).includes(given))
    throw new UsageError(
      `Unknown action "${given}".${didYouMean(given, ACTIONS)} Actions: ${ACTIONS.join(', ')}.`,
      usageHint(migrateCommand),
    );

  return given as Action;
}

/** --step, for rollback only: a whole number above 0. */
function parseSteps({ values }: CommandInput, action: Action): number | undefined {
  const raw = values.step as string | undefined;

  if (raw === undefined) return undefined;

  if (action !== 'rollback')
    throw new UsageError('--step is for "rollback".', usageHint(migrateCommand));

  const n = Number(raw);

  if (!/^\d+$/.test(raw) || n < 1)
    throw new UsageError(`--step must be a whole number above 0 (got "${raw}").`);

  return n;
}
