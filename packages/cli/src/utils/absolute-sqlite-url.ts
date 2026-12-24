import { isAbsolute, resolve } from 'node:path';

/**
 * A SQLite URL with a relative path (`sqlite://dev.db`, `sqlite:./dev.db`, `file:dev.db`) made
 * absolute against `cwd`, where the command was run: the runner it is handed to runs in the
 * workspace root. Any other URL, `:memory:`, and absolute paths come back as they are.
 */
export function absoluteSqliteUrl(url: string, cwd: string): string {
  const match = /^(sqlite:\/\/|sqlite:|file:)(?!\/\/)([^?#]*)(.*)$/i.exec(url);

  if (!match) return url;

  const scheme = match[1]!;
  const path = match[2]!;
  const rest = match[3] ?? '';

  if (path === '' || path === ':memory:' || isAbsolute(path)) return url;

  return `${scheme}${resolve(cwd, path)}${rest}`;
}
