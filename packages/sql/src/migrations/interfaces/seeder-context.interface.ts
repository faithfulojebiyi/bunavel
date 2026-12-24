import type { Token } from '@bunavel/core';
import type { SeedApp } from './seed-app.interface';

/** What a seeder gets besides `sql`. */
export interface SeederContext {
  /** The seeder's name: its file name without `.seeder.ts`. */
  readonly name: string;
  /** The booted app, when the seeders run with one (`bunavel seed` boots it by default). */
  readonly app: SeedApp | undefined;
  /** A provider of the app: `get(UsersService)`. Throws when there is no app. */
  get<T>(token: Token<T>): T;
}
