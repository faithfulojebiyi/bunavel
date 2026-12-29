import { addPath, type PathNode, trieNode } from './redactor';

/**
 * Where a value sits against the allowlist: `undefined` when all of it is allowed (no
 * allowlist, or a listed path at or above it), else the trie nodes it is reached through,
 * of which only the keys below are allowed (an empty array: none).
 */
export type AllowState = readonly PathNode[] | undefined;

/**
 * What value() and field() return for a value the allowlist drops (a string where only keys
 * under it are allowed): the caller leaves its key out.
 */
export const OMIT: unique symbol = Symbol('omit');

/**
 * A key, or a bracketed quoted key, index or `*`; parts after the first are joined by dots or
 * brackets. Stricter than redact paths, which skip what they can't read: a typo here would
 * silently drop fields.
 */
const FIELD_PATH =
  /^(?:[^.[\]]+|\[(?:\s*(?:"[^"]*"|'[^']*'|\d+)\s*|\*)\])(?:\.[^.[\]]+|\.?\[(?:\s*(?:"[^"]*"|'[^']*'|\d+)\s*|\*)\])*$/;

/** Whether `path` is a well-formed field path (`user.id`, `items.*.sku`, `headers["x-id"]`). */
export function isFieldPath(path: unknown): path is string {
  return typeof path === 'string' && path === path.trim() && FIELD_PATH.test(path);
}

/**
 * The fields a line may carry (`allowFields`), compiled once into a path trie. Values are
 * walked against it as they are sanitized: a key no listed path reaches is dropped, a listed
 * path keeps everything under it.
 */
export class AllowList {
  private readonly root: PathNode = trieNode();
  /** The state of a line's top-level fields. */
  readonly top: readonly PathNode[];

  constructor(paths: readonly string[]) {
    for (const path of paths) addPath(this.root, path);

    this.top = [this.root];
  }

  /**
   * The state of the value under `key`, given its parent's: undefined when all of it is
   * allowed, null when the key is dropped.
   */
  step(state: AllowState, key: string): AllowState | null {
    if (state === undefined) return undefined;

    let out: PathNode[] | undefined;

    for (const n of state) {
      const exact = n.children.get(key);
      const any = n.children.get('*');

      if (exact?.leaf || any?.leaf) return undefined;

      if (exact) (out ??= []).push(exact);

      if (any) (out ??= []).push(any);
    }

    return out ?? null;
  }

  /**
   * The state under `key` of a part an error always keeps (its `cause`, its `errors`): like
   * step(), but a key no path names is kept with nothing allowed below it.
   */
  keep(state: AllowState, key: string): AllowState {
    const next = this.step(state, key);

    return next === null ? [] : next;
  }
}
