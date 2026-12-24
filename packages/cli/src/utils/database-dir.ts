import { join, resolve } from 'node:path';
import type { BunavelConfig, ResolvedProject } from '../interfaces/config.interface';
import { databasePath } from './database-path';

/**
 * The absolute folder `bunavel migrate` or `bunavel seed` reads: `--dir` relative to where the
 * command runs, else the config's folder under the project's source root.
 */
export function databaseDir(
  config: BunavelConfig,
  project: ResolvedProject,
  kind: 'migrations' | 'seeders',
  cwd: string,
  given?: string,
): string {
  return given ? resolve(cwd, given) : join(project.sourceRoot, databasePath(config, kind));
}
