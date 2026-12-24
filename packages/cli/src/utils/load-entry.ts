/** A bunavel entry as seen from `dir`, else from the project root; undefined when neither has it. */
function resolveFrom(entry: string, dir: string): string | undefined {
  for (const from of [dir, process.cwd()]) {
    try {
      return Bun.resolveSync(entry, from);
    } catch {
      // try the next folder
    }
  }

  return undefined;
}

/**
 * The app's own copy of a bunavel entry (`bunavel/sql/migrations`), as `dir` or the project root
 * resolves it, so a runner and the app share one copy of the framework; `fallback` (the CLI's
 * copy) when neither can (a monorepo that links the packages itself).
 */
export async function loadEntry<T>(
  entry: string,
  fallback: () => Promise<T>,
  dir: string,
): Promise<T> {
  const path = resolveFrom(entry, dir);

  return path ? ((await import(path)) as T) : fallback();
}
