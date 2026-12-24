import type { Seeder } from './seeder.interface';

/** A seeder with its name, for an app bundled without its files. */
export interface NamedSeeder {
  readonly name: string;
  readonly seed: Seeder;
}
