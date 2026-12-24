import type { SeedApp } from './seed-app.interface';
import type { NamedSeeder } from './named-seeder.interface';

/** `runSeeders(sql, options)`. Give `directory` or `seeders`. */
export interface SeedOptions {
  /**
   * The folder of `*.seeder.ts` files (or `.js`, `.mjs`; its subfolders are not read),
   * relative to the current folder. They run in name order: start the names with a
   * number (`01-roles.seeder.ts`) to order them.
   */
  readonly directory?: string;
  /** The seeders themselves. They run in name order. */
  readonly seeders?: readonly NamedSeeder[];
  /**
   * Run only these, in the order given. A name matches with or without its leading number
   * (`roles` matches `01-roles`).
   */
  readonly only?: readonly string[];
  /** The booted app, for seeders that use its providers. */
  readonly app?: SeedApp;
  /** Called after each seeder ran, with how long it took. */
  readonly onSeeded?: (name: string, ms: number) => void;
}
