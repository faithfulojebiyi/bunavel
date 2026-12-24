import type { SQL } from 'bun';
import type { SeederContext } from './seeder-context.interface';

/** A seed file's function: its `seed` export, or its default export. */
export type Seeder = (sql: SQL, context: SeederContext) => Promise<unknown> | unknown;
