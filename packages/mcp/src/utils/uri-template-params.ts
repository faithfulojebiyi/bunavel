import { decode, type Expression, hasControl } from './uri-template-parse';
import type { UriVariables } from './uri-template';

export const PARAMS = new Set(['?', '&', ';']);

/**
 * Where `uri`'s parameters start, looking from `from` (where a path variable starts): with
 * several kinds declared (`{;v}{?q}`, `{?q}{&r}`), the kind whose lead comes first, since each
 * is optional. With `?` declared and present, `&` only continues the query, so `?` wins.
 */
export function paramsLeadIn(
  params: readonly Expression[],
  uri: string,
  from: number,
): string | undefined {
  const declared = new Set(params.map((p) => p.operator));

  if (declared.has('?') && uri.includes('?', from)) declared.delete('&');

  const leads = [...declared];

  if (leads.length <= 1) return leads[0];

  const found = leads
    .map((lead) => ({ lead, at: uri.indexOf(lead, from) }))
    .filter((f) => f.at !== -1)
    .sort((a, b) => a.at - b.at);

  return found[0]?.lead ?? leads[0];
}

/** `?q=1&page=2`, `;x=1`: each declared parameter optional, in any order, others ignored. */
export function matchParams(
  params: readonly Expression[],
  rest: string,
  out: UriVariables,
): UriVariables | null {
  if (rest === '') return out;

  if (!PARAMS.has(rest[0]!) || rest.includes('#')) return null;

  // Each declared name: whether it is exploded, and its prefix length.
  // `;` path parameters and `?`/`&` query parameters are told apart by their lead.
  const declared = new Map<string, { explode: boolean; max: number | undefined; path: boolean }>();

  for (const expr of params)
    expr.names.forEach((name, i) =>
      declared.set(name, {
        explode: expr.explodes[i]!,
        max: expr.maxLengths[i],
        path: expr.operator === ';',
      }),
    );

  for (const { path, token } of paramTokens(rest)) {
    const eq = token.indexOf('=');
    const name = decode(eq === -1 ? token : token.slice(0, eq));
    const spec = declared.get(name);

    if (!spec || spec.path !== path) continue;

    const raw = eq === -1 ? '' : token.slice(eq + 1);
    const items = (spec.explode ? raw.split(',') : [raw]).map(decode);

    if (items.some((v) => hasControl(v) || (spec.max !== undefined && v.length > spec.max)))
      return null;

    const previous = out[name];

    // Repeated exploded parameters (`?tag=a&tag=b`) append in place: linear, not quadratic.
    if (!spec.explode) out[name] = items[0]!;
    else if (Array.isArray(previous)) previous.push(...items);
    else out[name] = items;
  }

  return out;
}

/**
 * `rest`'s parameters: `;` path parameters up to the query, then `&`-separated query parameters.
 * A query value may hold `?`, `;` and `=` (`?url=https://x.dev/a?b=1`, `?q=a;b`).
 */
function* paramTokens(rest: string): Generator<{ path: boolean; token: string }> {
  const q = rest[0] === ';' ? rest.indexOf('?') : 0;
  const pathPart = q === -1 ? rest : rest.slice(0, q);
  const query = q === -1 ? '' : rest.slice(q + 1);

  if (rest[0] === ';')
    for (const token of pathPart.slice(1).split(';')) if (token) yield { path: true, token };

  for (const token of query.split('&')) if (token) yield { path: false, token };
}
