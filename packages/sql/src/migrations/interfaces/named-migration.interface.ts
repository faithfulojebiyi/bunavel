import type { Migration } from './migration.interface';

/** A migration with the name it is recorded under: its file name, without the extension. */
export interface NamedMigration extends Migration {
  readonly name: string;
}
