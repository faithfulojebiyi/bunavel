import { SQL } from 'bun';
import { CliError } from './logger';

/** A Bun SQL client for the URL; `readOnly` opens a SQLite file read-only, never creating it. */
export function openDatabase(url: string, readOnly: boolean): SQL {
  try {
    return readOnly ? new SQL(url, { readonly: true }) : new SQL(url);
  } catch (error) {
    throw new CliError(`Could not use the database URL: ${(error as Error).message}`);
  }
}
