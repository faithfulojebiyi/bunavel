import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { byName } from './by-name';

/**
 * The files in `directory` itself matching `pattern` (Bun.Glob), as absolute paths in name
 * order (Glob's own order isn't defined). A folder that doesn't exist has none.
 */
export async function listFiles(directory: string, pattern: string): Promise<string[]> {
  const cwd = resolve(directory);

  if (!existsSync(cwd)) return [];

  const files: string[] = [];

  for await (const file of new Bun.Glob(pattern).scan({ cwd, absolute: true, onlyFiles: true }))
    files.push(file);

  return files.sort(byName);
}
