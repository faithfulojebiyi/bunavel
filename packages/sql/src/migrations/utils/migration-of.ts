import type { Migration } from '../interfaces/migration.interface';

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/**
 * The migration a module exports: `up` (and `down`, `transaction`) as named exports, else as
 * fields of its default export.
 */
export function migrationOf(exports: Record<string, unknown>): Migration {
  const source = typeof exports.up === 'function' ? exports : exports.default;

  if (!isObject(source) || typeof source.up !== 'function')
    throw new Error('export an up(sql) function (and down(sql) to roll it back)');

  const { up, down, transaction } = source;

  if (down !== undefined && typeof down !== 'function') throw new Error('down must be a function');

  if (transaction !== undefined && typeof transaction !== 'boolean')
    throw new Error('transaction must be true or false');

  return {
    up: up as Migration['up'],
    down: down as Migration['down'],
    transaction,
  };
}
