import type { CommandInput } from '../interfaces/command.interface';
import { CliError } from './logger';

/** --url, else DATABASE_URL. Never printed: it usually holds a password. */
export function databaseUrl(input: CommandInput): string {
  const url = (input.values.url as string | undefined) ?? process.env.DATABASE_URL;

  if (!url) throw new CliError('No database: pass --url or set DATABASE_URL.');

  return url;
}
