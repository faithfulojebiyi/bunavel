import type { Token } from '@bunavel/core';

/** The booted app a seeder reads providers from: an application or an application context. */
export interface SeedApp {
  get<T>(token: Token<T>): T;
}
