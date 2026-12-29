import type { LogParts } from '../logger-core';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;

  const proto = Object.getPrototypeOf(value);

  return proto === Object.prototype || proto === null;
}

/** An object's type alone: `[User]`, `[Array(3)]`, `[Map]`. */
function placeholder(value: object): string {
  if (Array.isArray(value)) return `[Array(${value.length})]`;

  let name: unknown;

  try {
    name = (value as { constructor?: { name?: unknown } }).constructor?.name;
  } catch {}

  return `[${typeof name === 'string' && name ? name : 'Object'}]`;
}

/** An argument as message text; with `typesOnly` (an allowlist is set) objects show their type alone. */
function text(value: unknown, typesOnly: boolean): string {
  if (typeof value === 'string') return value;

  if (typeof value === 'object' && value !== null)
    return typesOnly
      ? placeholder(value)
      : Bun.inspect(value, { depth: 3, colors: false, compact: true });

  return String(value);
}

/**
 * A log call's arguments, console or pino style:
 *
 *   log.info('created', { userId })      // message, then fields
 *   log.error('failed', error)           // an Error becomes `err`
 *   log.info({ userId }, 'created')      // fields first
 *   log.error(error)                     // the error's message
 *   log.info('took', 12, 'ms')           // other values are appended to the message
 *
 * With `typesOnly` (the logger has an allowlist), an object appended to the message (a class
 * instance, an array, a Map) is written as its type alone (`[User]`), not inspected: its
 * contents would bypass the allowlist.
 */
export function parseArgs(args: ArrayLike<unknown>, typesOnly = false): LogParts {
  const first = args[0];
  let i = 1;
  let msg: string;
  let err: unknown;
  let fields: Record<string, unknown> | undefined;

  if (typeof first === 'string') msg = first;
  else if (first instanceof Error) {
    err = first;

    if (typeof args[1] === 'string') {
      msg = args[1];
      i = 2;
    } else msg = first.message;
  } else if (isPlainObject(first)) {
    fields = first;

    if (fields.err instanceof Error) {
      err = fields.err;
      const { err: _, ...rest } = fields;

      fields = rest;
    }

    if (typeof args[1] === 'string') {
      msg = args[1];
      i = 2;
    } else msg = '';
  } else msg = first === undefined ? '' : text(first, typesOnly);

  for (; i < args.length; i++) {
    const arg = args[i];

    if (arg instanceof Error && err === undefined) err = arg;
    else if (isPlainObject(arg)) fields = fields ? { ...fields, ...arg } : arg;
    else if (arg !== undefined) {
      const t = text(arg, typesOnly);

      msg = msg ? `${msg} ${t}` : t;
    }
  }

  return { msg, err, fields };
}
