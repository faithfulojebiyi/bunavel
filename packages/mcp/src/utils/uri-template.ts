import {
  decode,
  type Expression,
  hasControl,
  type Part,
  parseTemplate,
} from './uri-template-parse';
import { laterCount, leadOf } from './uri-template-parts';
import { matchParams, PARAMS, paramsLeadIn } from './uri-template-params';

/**
 * RFC 6570 URI templates, as resource templates use them: parsed once at boot, then matched
 * against the URIs clients read. Supports the simple (`{id}`), reserved (`{+path}`),
 * fragment (`{#f}`), label (`{.ext}`), path (`{/seg}`), path-parameter (`{;x}`) and query
 * (`{?q,page}`, `{&x}`) operators, with `*` explode on the list-shaped ones. Matched values are
 * percent-decoded.
 *
 * Matching is one left-to-right pass with no backtracking, so its time is linear in the URI
 * whatever the template. A variable ends at the first occurrence of what follows it (the next
 * literal, or the next expression's leading `.`, `/` or `#`), so `{y}-{m}-{d}` splits a date;
 * a reserved one (`{+x}`, `{#x}`) at the last, so `{+dir}/{name}` puts every `/` but the last
 * in `dir`, as does a variable followed by a final `{.ext}` or `{/x}`. Query and path parameters
 * are parsed apart, each optional and in any order, as expansion omits undefined ones.
 */

const MAX_LENGTH = 64 * 1024;

/** Characters a non-reserved value can't contain, by operator. */
const STOPS: Record<string, string> = { '': '/?#&', '.': '/.?#', '/': '/?#' };

export type UriVariables = Record<string, string | string[]>;

const isDotSegment = (segment: string) => segment === '.' || segment === '..';

export class UriTemplate {
  private readonly parts: Part[];
  /** The trailing query and path-parameter expressions, matched apart. */
  private readonly params: Expression[];

  /** Throws a TypeError for a template that is not RFC 6570, or that can't match unambiguously. */
  constructor(readonly template: string) {
    if (typeof template !== 'string' || template.length === 0 || template.length > MAX_LENGTH)
      throw new TypeError(`not a URI template: ${String(template)}`);

    const parts = parseTemplate(template);
    let start = parts.length;

    while (start > 0 && UriTemplate.isParams(parts[start - 1]!)) start--;

    this.parts = parts.slice(0, start);
    this.params = parts.slice(start) as Expression[];

    if (this.parts.some((p) => UriTemplate.isParams(p)))
      throw new TypeError(`"${template}": query and ;parameter expressions must end the template`);

    if (!parts.some((p) => typeof p !== 'string'))
      throw new TypeError(`"${template}" has no {variables}: use @Resource() for a fixed URI`);

    this.parts.forEach((part, i) => {
      const next = this.parts[i + 1];

      if (typeof part !== 'string' && next !== undefined && leadOf(next) === '')
        throw new TypeError(
          `"${template}": {${part.operator}${part.names.join(',')}} is followed by another variable with nothing between them`,
        );
    });
  }

  /** The template's variable names, in order. */
  get variableNames(): string[] {
    return [...this.parts, ...this.params].flatMap((p) => (typeof p === 'string' ? [] : p.names));
  }

  private static isParams(part: Part): boolean {
    return typeof part !== 'string' && PARAMS.has(part.operator);
  }

  /** The variables of `uri`, or null when it does not match. */
  match(uri: string): UriVariables | null {
    return this.matchWithBase(uri)?.variables ?? null;
  }

  /** The variables of `uri`, and `uri` without its parameters (`?q=1`, `;v=1`, `&r=2`). */
  matchWithBase(uri: string): { variables: UriVariables; base: string } | null {
    if (typeof uri !== 'string' || uri.length > MAX_LENGTH) return null;

    const out: UriVariables = {};
    let at = 0;

    for (let i = 0; i < this.parts.length; i++) {
      const part = this.parts[i]!;

      if (typeof part === 'string') {
        if (!uri.startsWith(part, at)) return null;

        at += part.length;
        continue;
      }

      const next = this.parts[i + 1];
      // With trailing parameters, the path part may stop where they start.
      const paramsLead = paramsLeadIn(this.params, uri, at);
      const follow = next && leadOf(next);
      // Ending at the last occurrence of what follows leaves later parts that need it too:
      // skip as many occurrences as they hold (`{+dir}/{name}/meta` ends `dir` two `/` back).
      const lastFollow = this.endsLast(i) ? laterCount(this.parts, i, follow ?? paramsLead) : false;
      const end = this.extent(uri, at, part, follow, paramsLead, lastFollow);

      if (end === -1) return null;

      const from = at + leadOf(part).length;

      // Right after a literal path `/` (not the `//` that ends `file://`, as in `file://{+path}`).
      const prev = this.parts[i - 1];
      const afterSlash =
        typeof prev === 'string' && prev.endsWith('/') && !/^[A-Za-z][\w+.-]*:\/\/$/.test(prev);

      if (!this.assign(out, part, uri.slice(from, end), afterSlash)) return null;

      at = end;
    }

    const rest = uri.slice(at);
    const base = uri.slice(0, at);

    if (this.params.length === 0) return rest === '' ? { variables: out, base } : null;

    const variables = matchParams(this.params, rest, out);

    return variables && { variables, base };
  }

  /**
   * Where the value of `part` (its lead at `at`) ends, or -1. `nextLead` must follow it;
   * undefined when it ends the path part, which may then stop at `paramsLead`.
   */
  private extent(
    uri: string,
    at: number,
    part: Expression,
    nextLead: string | undefined,
    paramsLead: string | undefined,
    lastFollow: number | false,
  ): number {
    const lead = leadOf(part);

    if (!uri.startsWith(lead, at)) return -1;

    const from = at + lead.length;
    const reserved = part.operator === '+' || part.operator === '#';
    let runEnd = uri.length;

    // With trailing parameters, even a reserved value stops where they begin.
    if (reserved && paramsLead !== undefined) {
      const params = uri.indexOf(paramsLead, from);

      if (params !== -1) runEnd = params;
    }

    if (!reserved) {
      // An exploded `{/x*}` or `{.x*}` crosses its own separator: its items are split on it.
      const own = part.exploded ? part.operator : '';
      const stops = [...STOPS[part.operator]!].filter((c) => c !== own).join('');

      for (let k = from; k < uri.length; k++)
        if (stops.includes(uri[k]!)) {
          runEnd = k;
          break;
        }
    }

    // Where what follows occurs, within the run (or right at its end): the first occurrence,
    // or the last when the rest can hold no more of it.
    const follow = nextLead ?? paramsLead;

    if (follow) {
      let found =
        lastFollow === false ? uri.indexOf(follow, from + 1) : uri.lastIndexOf(follow, runEnd);

      // Step back past the occurrences later parts need.
      for (let skip = lastFollow || 0; skip > 0 && found > from; skip--)
        found = uri.lastIndexOf(follow, found - follow.length);

      if (found > from && found <= runEnd) return found;

      if (nextLead !== undefined) return -1;
    }

    // It ends the path part: its run must reach the end of the URI or the parameters.
    if (runEnd <= from) return -1;

    if (runEnd === uri.length) return runEnd;

    return paramsLead !== undefined && uri.startsWith(paramsLead, runEnd) ? runEnd : -1;
  }

  /**
   * Whether the variable at `i` ends at the last occurrence of what follows it: when it is
   * reserved, or when what follows is the path part's final expression and a non-exploded
   * `{.x}` or `{/x}`, which can't hold its own lead.
   */
  private endsLast(i: number): boolean {
    const part = this.parts[i] as Expression;

    if (part.operator === '+' || part.operator === '#') return true;

    const next = this.parts[i + 1];

    return (
      next !== undefined &&
      i + 1 === this.parts.length - 1 &&
      typeof next !== 'string' &&
      (next.operator === '.' || next.operator === '/') &&
      !next.exploded
    );
  }

  /**
   * Sets `part`'s variables from `raw`, decoded; false when a value can't be one. A non-reserved
   * value stops at `/` in the URI, so one whose decoding brings back a `/` or `\\`, or that is `.`
   * or `..`, is refused: `%2e%2e%2f` can't walk out of a directory.
   */
  private assign(out: UriVariables, part: Expression, raw: string, afterSlash = false): boolean {
    const reserved = part.operator === '+' || part.operator === '#';

    const value = (text: string, max: number | undefined): string | undefined => {
      const decoded = decode(text);

      if (max !== undefined && decoded.length > max) return undefined;

      // Control characters (`%00`, `%0A`) are never part of a name or a path.
      if (hasControl(decoded)) return undefined;

      // A reserved value may hold `/`, but never a `.` or `..` segment that walks up a path, nor
      // start a new root right after a `/` (`file:///base//etc/passwd`).
      if (reserved)
        return decoded.split(/[/\\]/).some(isDotSegment) || (afterSlash && /^[/\\]/.test(decoded))
          ? undefined
          : decoded;

      return /[/\\]/.test(decoded) || isDotSegment(decoded) ? undefined : decoded;
    };

    const all = (texts: string[]): string[] | undefined => {
      const single = part.names.length === 1;
      const decoded = texts.map((text, i) => value(text, part.maxLengths[single ? 0 : i]));

      return decoded.every((v) => v !== undefined) ? (decoded as string[]) : undefined;
    };

    if (part.names.length === 1) {
      // Exploded items are split on `,`, and on the operator's own separator for `/` and `.`.
      const own = part.operator === '/' || part.operator === '.' ? part.operator : ',';
      const items = part.exploded ? raw.split(own).flatMap((item) => item.split(',')) : [raw];
      const decoded = all(items);

      // An empty path segment (`base//etc`) would make a joined path absolute.
      if (!decoded || (part.exploded && own === '/' && decoded.includes(''))) return false;

      // An exploded variable is always a list, one item or many.
      out[part.names[0]!] = part.exploded ? decoded : decoded[0]!;

      return true;
    }

    // {a,b}: one value per name, in order; the last takes what remains.
    const values = raw.split(',');
    const texts = part.names.map((_, i) =>
      i === part.names.length - 1 ? values.slice(i).join(',') : (values[i] ?? ''),
    );
    const decoded = all(texts);

    if (!decoded) return false;

    part.names.forEach((name, i) => {
      if (decoded[i]) out[name] = decoded[i];
    });

    return true;
  }
}
