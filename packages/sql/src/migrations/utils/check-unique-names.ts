/** Throws when two migrations (or seeders) share a name: one would never run. */
export function checkUniqueNames(names: readonly string[], kind: 'migration' | 'seeder'): void {
  const seen = new Set<string>();

  for (const name of names) {
    if (seen.has(name)) throw new Error(`Two ${kind}s are named "${name}": rename one of them.`);

    seen.add(name);
  }
}
