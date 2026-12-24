// Run by `bunavel repl` as `bun <this file> <module file>`, in the app's folder: imports the
// file, finds the root module it exports and opens the REPL on it. A `repl.ts` is run directly
// instead, since it starts the REPL itself.
import { dirname } from 'node:path';
import type { Class } from '@bunavel/core';
import { findRootModule } from '../utils/find-root-module';
import { loadEntry } from '../utils/load-entry';

type ReplEntry = typeof import('@bunavel/http/repl');

/** Prints a usage problem (no stack: it isn't a bug) and exits 1. */
function fail(message: string): never {
  console.error(`bunavel repl: ${message}`);
  process.exit(1);
}

function rootOf(exports: Record<string, unknown>, file: string): Class {
  try {
    return findRootModule(exports, file);
  } catch (error) {
    return fail((error as Error).message);
  }
}

const file = process.argv[2] ?? fail('no module file given');
// An error while importing the file or booting the app is thrown as it is, with its stack.
const exports = (await import(file)) as Record<string, unknown>;
// The app's own bunavel/repl, so the REPL and the app share one copy of the framework.
const { repl } = await loadEntry<ReplEntry>(
  'bunavel/repl',
  () => import('@bunavel/http/repl'),
  dirname(file),
);

await repl(rootOf(exports, file));
// Stdin can keep the process alive after the session; the app has closed by now.
process.exit(0);
