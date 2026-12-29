/** One `{...}` expression of a URI template. */
export type Expression = {
  operator: string;
  names: string[];
  /** Whether any of its variables is exploded (`*`). */
  exploded: boolean;
  /** Each name's explode modifier. */
  explodes: boolean[];
  /** Each name's `{x:3}` prefix length, when it has one: its value is at most that long. */
  maxLengths: Array<number | undefined>;
};
/** A literal, or an expression. */
export type Part = string | Expression;

const OPERATORS = new Set(['+', '#', '.', '/', '?', '&', ';']);
const VAR_NAME = /^[A-Za-z0-9_]([A-Za-z0-9_.]|%[0-9A-Fa-f]{2})*$/;

/** Splits an RFC 6570 template into literals and expressions; a TypeError when it isn't one. */
export function parseTemplate(template: string): Part[] {
  const parts: Part[] = [];
  const seen = new Set<string>();
  let i = 0;

  while (i < template.length) {
    const open = template.indexOf('{', i);

    if (open === -1) {
      parts.push(template.slice(i));
      break;
    }

    if (open > i) parts.push(template.slice(i, open));

    const close = template.indexOf('}', open);

    if (close === -1) throw new TypeError(`"${template}": unclosed {`);

    const expr = template.slice(open + 1, close);
    const operator = OPERATORS.has(expr[0] ?? '') ? expr[0]! : '';
    const specs = expr.slice(operator.length).split(',');
    // varspec = varname [ ":" 1*4DIGIT (1-9999) / "*" ]: a prefix or an explode, not both.
    const varspecs = specs.map((s) => /^([^:*]*)(?::([1-9]\d{0,3}))?(\*)?$/.exec(s));

    if (varspecs.some((m) => !m || !VAR_NAME.test(m[1]!) || (m[2] && m[3])))
      throw new TypeError(`"${template}": {${expr}} is not a valid expression`);

    const names = varspecs.map((m) => m![1]!);
    const explodes = varspecs.map((m) => m![3] !== undefined);
    const exploded = explodes.some(Boolean);
    const maxLengths = varspecs.map((m) => (m![2] === undefined ? undefined : Number(m![2])));

    for (const name of names) {
      if (name === '__proto__') throw new TypeError(`"${template}": {${name}} is a reserved name`);

      if (seen.has(name)) throw new TypeError(`"${template}": {${name}} appears twice`);

      seen.add(name);
    }

    // `{/a,b}` expands to `/1/2`, which a path variable (stopping at `/`) can't hold.
    if (names.length > 1 && (operator === '/' || operator === '.'))
      throw new TypeError(
        `"${template}": {${expr}} can't be matched; use {${operator}a}{${operator}b}`,
      );

    parts.push({ operator, names, exploded, explodes, maxLengths });
    i = close + 1;
  }

  if (parts.some((p) => typeof p === 'string' && /[{}]/.test(p)))
    throw new TypeError(`"${template}": unbalanced braces`);

  return parts;
}

/** Percent-decodes `value`; a malformed escape is kept as is. */
export function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** Whether `text` holds a control character (`%00`, `%0A` decoded). */
export function hasControl(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);

    if (code < 0x20 || code === 0x7f) return true;
  }

  return false;
}
