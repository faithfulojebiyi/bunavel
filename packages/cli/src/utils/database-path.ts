import { DEFAULT_MIGRATIONS_DIR, DEFAULT_SEEDERS_DIR } from '../cli.constants';
import type { BunavelConfig } from '../interfaces/config.interface';

/** A project's migrations or seeders folder, relative to its source root (`database` config). */
export function databasePath(config: BunavelConfig, kind: 'migrations' | 'seeders'): string {
  return (
    config.database?.[kind] ??
    (kind === 'migrations' ? DEFAULT_MIGRATIONS_DIR : DEFAULT_SEEDERS_DIR)
  );
}
