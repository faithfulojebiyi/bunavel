import { CliError } from './logger';

/** The databases the SQL commands work on, by the SQL they speak. */
export type UrlDialect = 'postgres' | 'mysql' | 'sqlite';

/** The dialect a database URL's scheme names. */
export function urlDialect(url: string): UrlDialect {
  const scheme = /^([a-z]+):/i.exec(url)?.[1]?.toLowerCase();

  if (scheme === 'postgres' || scheme === 'postgresql') return 'postgres';

  if (scheme === 'mysql' || scheme === 'mariadb') return 'mysql';

  if (scheme === 'sqlite' || scheme === 'file') return 'sqlite';

  throw new CliError(
    'Unsupported database URL: use postgres://, mysql://, mariadb:// or sqlite:// (or file:).',
  );
}
