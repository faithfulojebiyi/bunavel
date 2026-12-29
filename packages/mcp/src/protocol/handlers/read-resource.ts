import { McpExecutionContext } from '../../execution/mcp-execution-context';
import type { McpCall } from '../../execution/mcp-call';
import type { JsonObject } from '../../interfaces/protocol.interface';
import type { McpResourceEntry, McpResourceTemplateEntry } from '../../registry/mcp-entries';
import type { McpView } from '../../registry/mcp-view';
import type { UriVariables } from '../../utils/uri-template';
import { ErrorCode } from '../error-codes';
import { toMcpError } from '../map-error';
import { McpError, resourceNotFound } from '../mcp-error';
import { isInputRequired, toReadResourceResult } from '../results';
import { decodedKey, normalized } from '../../utils/normalize-uri';
import { type DispatchDeps, runEntry, stringParam, withCacheHint } from './dispatch-deps';

type Found = { entry: McpResourceEntry | McpResourceTemplateEntry; variables: UriVariables };

/**
 * The fixed resource at `uri` or another spelling of it (`app%2Fsettings` for `app/settings`):
 * `{ found }` with it, or with undefined when `filter` hides it; null when there is none.
 */
function fixedAt(view: McpView, uri: string): { found: Found | undefined } | null {
  const exact = view.resource(uri);

  if (exact) return { found: { entry: exact, variables: {} } };

  const shadow = view.shadow(uri);

  if (!shadow) return null;

  return { found: view.resources.includes(shadow) ? { entry: shadow, variables: {} } : undefined };
}

/**
 * The resource or template that serves `uri`: a fixed resource first, then templates in order.
 * Another spelling of a fixed resource, or it with a template's parameters, query or fragment
 * (`app/settings?v=1`, `app/settings#x`), is that resource, never a template's: its scopes and guards apply, and
 * one `filter` hides stays hidden.
 */
export function findResource(view: McpView, uri: string): Found | undefined {
  const fixed = fixedAt(view, uri);

  if (fixed) return fixed.found;

  const href = normalized(uri);

  for (const entry of view.resourceTemplates) {
    const matched = entry.template.matchWithBase(uri) ?? entry.template.matchWithBase(href);

    if (!matched) continue;

    const owner =
      (matched.base === uri ? null : fixedAt(view, matched.base)) ?? bareOwner(view, entry, uri);

    return owner ? owner.found : { entry, variables: matched.variables };
  }

  return undefined;
}

/**
 * A fixed resource a template's `{#f}` or `{+path}` value would read under its own URI plus a
 * query or fragment (`frag://secret#x`): the URI without its fragment, then without its query.
 * A template whose own text holds `?` or `#` (`notes://list?tag={tag}`) takes those itself.
 */
function bareOwner(
  view: McpView,
  entry: McpResourceTemplateEntry,
  uri: string,
): { found: Found | undefined } | null {
  const literal = entry.uriTemplate.replace(/\{[^}]*\}/g, '');

  // A literal `#` takes fragments; a literal `?` takes queries, but not fragments.
  if (literal.includes('#')) return null;

  const bares = [uri.replace(/#[^]*$/, '')];

  if (!literal.includes('?')) bares.push(uri.replace(/[?#][^]*$/, ''));

  for (const bare of new Set(bares)) {
    const owner = bare === uri ? null : fixedAt(view, bare);

    if (owner) return owner;
  }

  return null;
}

/**
 * What a subscription to `uri` is matched on: the fixed resource it reads, else `uri` itself,
 * fully decoded. So `notes://secret?v=1` hears `resourceUpdated('notes://secret')`.
 */
export function resourceKey(view: McpView | undefined, uri: string): string {
  const found = view && URL.canParse(uri) ? findResource(view, uri) : undefined;

  return decodedKey(found && 'uri' in found.entry ? found.entry.uri : uri);
}

/** `resources/read`. */
export async function readResource(
  deps: DispatchDeps,
  call: McpCall,
  view: McpView,
): Promise<JsonObject> {
  const uri = stringParam(call.params, 'uri');

  if (!URL.canParse(uri))
    throw new McpError(ErrorCode.InvalidParams, `Resource URI ${uri} is invalid`, {
      uri,
      reason: 'invalid_uri',
    });

  const found = findResource(view, uri);

  if (!found) throw resourceNotFound(uri);

  const { entry, variables } = found;

  try {
    const ctx = new McpExecutionContext(
      call,
      entry.info,
      variables as Record<string, unknown>,
      new URL(uri),
    );
    const value = await runEntry(entry, ctx);

    if (isInputRequired(value)) {
      if (call.serving.era === 'modern') return value as JsonObject;

      throw new McpError(
        ErrorCode.InternalError,
        `Resource ${uri} needs more input, which needs protocol revision 2026-07-28`,
      );
    }

    const result = await toReadResourceResult(value, uri, entry.options.mimeType);

    return withCacheHint(result as unknown as JsonObject, entry.options.cache);
  } catch (error) {
    throw toMcpError(error, deps.map, deps.report, uri);
  }
}
