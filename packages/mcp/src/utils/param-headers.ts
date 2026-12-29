/**
 * SEP-2243 request headers: the Base64 sentinel encoding of `Mcp-Name` / `Mcp-Param-*`
 * values, and the `x-mcp-header` declarations of a tool's input schema, which the server
 * checks against the body on HTTP `tools/call` requests.
 */

/** RFC 9110 `tchar`. */
const TOKEN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const SAFE_VALUE = /^[\x21-\x7e]([\x20-\x7e\t]*[\x21-\x7e])?$/;
const SENTINEL_START = '=?base64?';
const SENTINEL_END = '?=';
/** Canonical Base64: whole quads, padding only as needed. */
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
/** A decimal the header may carry for a number: `42`, `-7`, `42.0`. */
const DECIMAL = /^-?\d+(\.\d+)?$/;

/** One `x-mcp-header` declaration: the header's name part and the argument path it mirrors. */
export interface ParamHeader {
  name: string;
  path: string[];
  type: 'string' | 'integer' | 'boolean';
}

/**
 * Decodes a header value: a complete Base64 sentinel (`=?base64?…?=`) to its UTF-8 text, any
 * other value as is; undefined if invalid. The rules match the reference SDK's
 * (@modelcontextprotocol/server, decodeMcpParamValue), except that a leading U+FEFF is kept.
 */
export function decodeHeaderValue(value: string): string | undefined {
  if (!(value.startsWith(SENTINEL_START) && value.endsWith(SENTINEL_END)))
    return SAFE_VALUE.test(value) || value === '' ? value : undefined;

  const payload = value.slice(SENTINEL_START.length, value.length - SENTINEL_END.length);

  if (!BASE64.test(payload)) return undefined;

  try {
    // A leading U+FEFF is part of the value, not a byte order mark to drop.
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
      Uint8Array.fromBase64(payload, { lastChunkHandling: 'strict' }),
    );
  } catch {
    return undefined;
  }
}

/**
 * A primitive argument's header form: strings as is, booleans `true`/`false`, numbers in
 * decimal. Undefined for a number with none (non-finite, or an integer past the safe range).
 */
function headerForm(value: string | number | boolean): string | undefined {
  if (typeof value !== 'number') return String(value);

  if (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value)))
    return undefined;

  return String(value);
}

/** Encodes a value for a header: as is when plain ASCII, else the Base64 sentinel. */
export function encodeHeaderValue(value: string): string {
  // A plain value that looks like the sentinel's start is encoded too, so it reads back as is.
  if (SAFE_VALUE.test(value) && !value.startsWith('=?')) return value;

  return `=?base64?${new TextEncoder().encode(value).toBase64()}?=`;
}

/**
 * The `x-mcp-header` declarations of an input schema, checked against SEP-2243: names are
 * tokens, unique ignoring case, on primitive (string, integer, boolean) properties reachable
 * from the root through `properties` alone. Throws at boot for an invalid one, which clients
 * would otherwise drop from `tools/list`.
 */
export function scanParamHeaders(schema: Record<string, unknown>, where: string): ParamHeader[] {
  const out: ParamHeader[] = [];
  const seen = new Set<string>();

  const visit = (node: unknown, path: string[], reachable: boolean): void => {
    if (typeof node !== 'object' || node === null) return;

    if (Array.isArray(node)) {
      for (const item of node) visit(item, path, false);

      return;
    }

    const obj = node as Record<string, unknown>;
    const header = obj['x-mcp-header'];

    if (header !== undefined) {
      const at = path.length ? path.join('.') : '(root)';

      if (!reachable || path.length === 0)
        throw new TypeError(
          `${where}: x-mcp-header on ${at} must sit on a property reached from the root through "properties" alone`,
        );

      if (typeof header !== 'string' || !TOKEN.test(header))
        throw new TypeError(
          `${where}: x-mcp-header ${JSON.stringify(header)} on ${at} is not an HTTP token`,
        );

      const type = obj.type;

      if (type !== 'string' && type !== 'integer' && type !== 'boolean')
        throw new TypeError(
          `${where}: x-mcp-header on ${at} needs a string, integer or boolean property (got ${JSON.stringify(type)})`,
        );

      const key = header.toLowerCase();

      if (seen.has(key))
        throw new TypeError(`${where}: x-mcp-header "${header}" is declared twice`);

      seen.add(key);
      out.push({ name: header, path, type });
    }

    for (const [k, v] of Object.entries(obj)) {
      if (k === 'properties' && typeof v === 'object' && v !== null && !Array.isArray(v)) {
        for (const [prop, child] of Object.entries(v)) visit(child, [...path, prop], reachable);
      } else if (k !== 'x-mcp-header') {
        visit(v, path, false);
      }
    }
  };

  visit(schema, [], true);

  return out;
}

function valueAt(args: unknown, path: string[]): unknown {
  let node = args;

  for (const key of path) {
    // Own properties only: `constructor` or `toString` is not an argument that was set.
    if (
      typeof node !== 'object' ||
      node === null ||
      Array.isArray(node) ||
      !Object.hasOwn(node, key)
    )
      return undefined;

    node = (node as Record<string, unknown>)[key];
  }

  return node;
}

/**
 * Checks each declared `Mcp-Param-*` header against the call's arguments, by the reference
 * SDK's rules (@modelcontextprotocol/server, validateMcpParamHeaders): an argument with a value
 * needs its header, decoding to the argument's header form (integers compared as numbers, so
 * `42.0` names 42); an object or array argument is refused (a header can't name it); an absent
 * argument expects no header, and one sent anyway is ignored. Returns the problem, or undefined.
 */
export function checkParamHeaders(
  declared: readonly ParamHeader[],
  headers: Headers,
  args: unknown,
): string | undefined {
  for (const { name, path, type } of declared) {
    const raw = headers.get(`mcp-param-${name}`);
    const value = valueAt(args, path);
    const where = `Mcp-Param-${name}`;
    const arg = `arguments.${path.join('.')}`;

    if (value === undefined || value === null) continue;

    // Refused here, never left to the input schema: one that coerces (z.coerce) would accept a
    // body value the header doesn't name.
    if (typeof value === 'object')
      return `${arg} is not a primitive, so the ${where} header can't name it`;

    const form = headerForm(value as string | number | boolean);

    // Refused with or without a header (where the reference SDK lets it through headerless): a
    // coercing schema would run with a value no header could name.
    if (form === undefined)
      return `${arg} (${JSON.stringify(value)}) has no header form, so the ${where} header can't name it`;

    if (raw === null) return `${arg} is set but the ${where} header is absent`;

    // Headers.get() already drops the HTTP whitespace around it: anything else is the value's.
    const decoded = decodeHeaderValue(raw);

    if (decoded === undefined) return `the ${where} header carries an invalid value`;

    const same =
      type === 'integer' && typeof value === 'number' && DECIMAL.test(decoded)
        ? Number(decoded) === value
        : decoded === form;

    if (!same)
      return `the ${where} header names "${decoded}" but ${arg} is ${JSON.stringify(value)}`;
  }

  return undefined;
}
