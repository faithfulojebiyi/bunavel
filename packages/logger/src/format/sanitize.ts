import type { LogLimits } from '../interfaces/logger-module-options.interface';
import { type AllowList, type AllowState, OMIT } from './allow-list';
import { serializeError } from './serialize-error';
import type { PathNode, Redactor } from './redactor';
import { entriesOf, isBinary, put, summarizeBinary, truncate } from './values';

export interface SanitizeConfig {
  limits: LogLimits;
  redactor: Redactor | undefined;
  /** `allowFields`: only the fields it lists are written. */
  allow?: AllowList;
  /** By key: built-in `err`, `req`, `res` plus the app's. */
  serializers: Record<string, (value: unknown) => unknown>;
}

/**
 * Turns any value into one JSON.stringify and Bun.inspect handle safely: circular references,
 * BigInt, Errors (causes, AggregateError), binary data, Maps and Sets, getters that throw,
 * huge strings and deep or wide structures, with configured paths and secret keys censored.
 */
/** Keys every line writes itself, which fields can't take (they become `_name`). */
const RESERVED = new Set([
  'time',
  'level',
  'msg',
  'context',
  'err',
  'requestId',
  'traceId',
  'spanId',
]);

export class Sanitizer {
  private readonly rootNodes: PathNode[] | undefined;
  /** The allowlist state of top-level fields, and of the line's error (`err`). */
  private readonly topAllow: AllowState;
  private readonly errAllow: AllowState;
  /**
   * The objects being sanitized, for cycles: one array reused by every line (pushes and pops
   * pair up), so a line of primitive fields allocates none.
   */
  private readonly stack: unknown[] = [];

  constructor(readonly config: SanitizeConfig) {
    const root = config.redactor?.root;

    this.rootNodes = root && root.children.size > 0 ? [root] : undefined;
    this.topAllow = config.allow?.top;
    this.errAllow = config.allow?.keep(this.topAllow, 'err');
  }

  /** The allowlist state under `key` (null: dropped); everything when there is no allowlist. */
  allowed(state: AllowState, key: string): AllowState | null {
    return state === undefined ? undefined : this.config.allow!.step(state, key);
  }

  /** Whether a top-level field named `key` is written whole (no allowlist, or one listing it). */
  allowsField(key: string): boolean {
    return this.allowed(this.topAllow, key) === undefined;
  }

  /** Copies `src`'s fields into `out`, sanitized (top-level keys). */
  fields(src: Readonly<Record<string, unknown>>, out: Record<string, unknown>): void {
    // A serializer or toJSON that logs through this logger: that line gets a stack of its
    // own, so what the outer line is in the middle of isn't seen as a cycle.
    const stack = this.stack.length === 0 ? this.stack : [];

    for (const key in src) {
      if (!Object.hasOwn(src, key)) continue;

      let value: unknown;

      try {
        value = src[key];
      } catch (error) {
        value = `[Unreadable: ${(error as Error)?.message ?? String(error)}]`;
      }

      if (value === undefined) continue;

      // The line's own keys (time, level, msg, context, err, requestId, traceId, spanId) stay
      // the line's: a field or binding of that name is written with a leading underscore (and
      // allowed by that name).
      const name = RESERVED.has(key) ? `_${key}` : key;
      const allow = this.allowed(this.topAllow, name);

      if (allow === null) continue;

      const kept = this.field(key, value, this.rootNodes, allow, 0, stack);

      if (kept !== OMIT) put(out, name, kept);
    }
  }

  /** The error passed to a log call, serialized. */
  error(err: unknown): unknown {
    return serializeError(err, this, [], 0, this.errAllow);
  }

  /**
   * One keyed value: censored, run through its serializer, then sanitized. `allow` is its own
   * allowlist state (the caller stepped to it, dropping keys that step drops).
   */
  field(
    key: string,
    value: unknown,
    nodes: readonly PathNode[] | undefined,
    allow: AllowState,
    depth: number,
    stack: unknown[],
  ): unknown {
    const redactor = this.config.redactor;
    const next = redactor?.step(nodes, key);

    // Under a partly allowed key, a censored value or a failure note is dropped instead: the
    // key itself isn't on the list, and a note can carry the value's text.
    if (redactor?.hides(key, next)) return allow === undefined ? redactor.censor : OMIT;

    // Own keys only: `__proto__` or `constructor` must not find Object.prototype's.
    const serializers = this.config.serializers;
    const serializer = Object.hasOwn(serializers, key) ? serializers[key] : undefined;

    if (serializer) {
      try {
        value = serializer(value);
      } catch (error) {
        if (allow !== undefined) return OMIT;

        return `[Serializer failed: ${(error as Error)?.message ?? String(error)}]`;
      }
    }

    return this.value(value, next, allow, depth, stack);
  }

  value(
    value: unknown,
    nodes: readonly PathNode[] | undefined,
    allow: AllowState,
    depth: number,
    stack: unknown[],
  ): unknown {
    // Only keys under it are allowed: a value that has none (a string, a number) is dropped.
    if (allow !== undefined && (value === null || typeof value !== 'object')) return OMIT;

    switch (typeof value) {
      case 'string': {
        // Cut, with credentials stripped (a DSN, `password=...`, a token in a query).
        const max = this.config.limits.maxStringLength;

        return this.config.redactor ? this.config.redactor.cut(value, max) : truncate(value, max);
      }

      case 'number':
        return Number.isFinite(value) ? value : String(value);
      case 'boolean':
        return value;
      case 'bigint':
        return value.toString();
      case 'undefined':
        return null;
      case 'symbol':
        return value.toString();
      case 'function':
        return `[Function ${value.name || 'anonymous'}]`;
    }

    if (value === null) return null;

    const obj = value as object;

    if (stack.includes(obj)) return '[Circular]';

    if (obj instanceof Error) return serializeError(obj, this, stack, 0, allow);

    if (obj instanceof Date)
      return allow !== undefined ? OMIT : Number.isNaN(obj.getTime()) ? null : obj.toISOString();

    if (isBinary(obj)) return allow !== undefined ? OMIT : summarizeBinary(obj);

    const limits = this.config.limits;

    if (depth >= limits.maxDepth) return Array.isArray(obj) ? '[Array]' : '[Object]';

    stack.push(obj);

    try {
      if (Array.isArray(obj) || obj instanceof Set)
        return this.list(obj, nodes, allow, depth, stack);

      if (obj instanceof Map) return this.record(obj.entries(), nodes, allow, depth, stack);

      if (obj instanceof Headers) return this.record(obj.entries(), nodes, allow, depth, stack);

      const toJSON = (obj as { toJSON?: unknown }).toJSON;

      if (typeof toJSON === 'function') {
        const json: unknown = toJSON.call(obj);

        if (json !== obj) return this.value(json, nodes, allow, depth, stack);
      }

      return this.record(entriesOf(obj), nodes, allow, depth, stack);
    } catch (error) {
      if (allow !== undefined) return OMIT;

      return `[Unserializable: ${(error as Error)?.message ?? String(error)}]`;
    } finally {
      stack.pop();
    }
  }

  private list(
    items: Iterable<unknown>,
    nodes: readonly PathNode[] | undefined,
    allow: AllowState,
    depth: number,
    stack: unknown[],
  ): unknown[] {
    const max = this.config.limits.maxArrayLength;
    const out: unknown[] = [];
    let n = 0;
    const size = Array.isArray(items) ? items.length : (items as Set<unknown>).size;

    for (const item of items) {
      if (n++ >= max) {
        out.push(`… ${size - max} more`);
        break;
      }

      // Array items are reached by index: `items.0.password`, or `items.*.password`.
      const key = String(n - 1);
      const itemAllow = this.allowed(allow, key);

      if (itemAllow === null) continue;

      const v = this.field(key, item, nodes, itemAllow, depth + 1, stack);

      if (v !== OMIT) out.push(v);
    }

    return out;
  }

  private record(
    entries: Iterable<[unknown, unknown]>,
    nodes: readonly PathNode[] | undefined,
    allow: AllowState,
    depth: number,
    stack: unknown[],
  ): Record<string, unknown> {
    const max = this.config.limits.maxKeys;
    const out: Record<string, unknown> = {};
    let n = 0;
    let more = 0;

    for (const [k, v] of entries) {
      if (v === undefined) continue;

      const key = typeof k === 'string' ? k : String(k);
      const keyAllow = this.allowed(allow, key);

      // Dropped keys aren't counted: nothing says they were there.
      if (keyAllow === null) continue;

      if (n >= max) {
        more++;
        continue;
      }

      const value = this.field(key, v, nodes, keyAllow, depth + 1, stack);

      if (value === OMIT) continue;

      n++;
      put(out, key, value);
    }

    if (more > 0) out['…'] = `${more} more keys`;

    return out;
  }
}
