import type {
  JsonObject,
  JsonRpcNotification,
  RequestId,
  ServerCapabilities,
} from '../interfaces/protocol.interface';
import type { AuthInfo } from '../interfaces/auth-info.interface';
import type { McpChange, McpNotifier } from '../mcp-notifier';
import { META } from '../mcp.constants';
import type { McpView } from '../registry/mcp-view';
import { findResource } from './handlers/read-resource';
import { isPlainObject } from './jsonrpc';
import { decodedKey } from '../utils/normalize-uri';

/** What a `subscriptions/listen` request asks to hear about. */
export interface ListenFilter {
  toolsListChanged?: boolean;
  promptsListChanged?: boolean;
  resourcesListChanged?: boolean;
  resourceSubscriptions?: string[];
}

/** The most resources one subscription names: each is resolved, and notified per spelling. */
export const MAX_RESOURCE_SUBSCRIPTIONS = 256;

export const INVALID_FILTER = `Invalid params: 'notifications' is required and must be a valid SubscriptionFilter (at most ${MAX_RESOURCE_SUBSCRIPTIONS} distinct resourceSubscriptions)`;

/** The request's filter, or undefined when it is not a valid one. */
export function parseListenFilter(params: JsonObject): ListenFilter | undefined {
  const filter = params.notifications;

  if (!isPlainObject(filter)) return undefined;

  for (const key of ['toolsListChanged', 'promptsListChanged', 'resourcesListChanged'] as const)
    if (filter[key] !== undefined && typeof filter[key] !== 'boolean') return undefined;

  const subs = filter.resourceSubscriptions;

  if (
    subs !== undefined &&
    !(
      Array.isArray(subs) &&
      subs.every((s) => typeof s === 'string') &&
      new Set(subs).size <= MAX_RESOURCE_SUBSCRIPTIONS
    )
  )
    return undefined;

  return filter as ListenFilter;
}

/**
 * The part of the filter the server honors: what the client opted in to and the server offers
 * now. A kind with nothing yet is left out (as the spec has it); a client discovers again to
 * see one that appeared later.
 */
export function honoredSubset(requested: ListenFilter, caps: ServerCapabilities): ListenFilter {
  const honored: ListenFilter = {};

  if (requested.toolsListChanged === true && caps.tools?.listChanged === true)
    honored.toolsListChanged = true;

  if (requested.promptsListChanged === true && caps.prompts?.listChanged === true)
    honored.promptsListChanged = true;

  if (requested.resourcesListChanged === true && caps.resources?.listChanged === true)
    honored.resourcesListChanged = true;

  if (requested.resourceSubscriptions?.length && caps.resources?.subscribe === true)
    honored.resourceSubscriptions = [...new Set(requested.resourceSubscriptions)];

  return honored;
}

/**
 * Drops subscriptions to resources this request may not read: ones `filter` hides from it, and,
 * with a verified token, ones whose `scopes` the token lacks. They are left out of the
 * acknowledgement too.
 */
export function visibleSubset(
  filter: ListenFilter,
  view: McpView,
  authInfo: AuthInfo | undefined,
): ListenFilter {
  const { resourceSubscriptions, ...rest } = filter;

  if (!resourceSubscriptions) return filter;

  const visible = resourceSubscriptions.filter((uri) => {
    const found = URL.canParse(uri) ? findResource(view, uri) : undefined;
    const scopes = found?.entry.options.scopes ?? [];

    return found !== undefined && (!authInfo || scopes.every((s) => authInfo.scopes.includes(s)));
  });

  return visible.length > 0 ? { ...rest, resourceSubscriptions: visible } : rest;
}

/** `resources` maps each subscribed URI, fully decoded, to the forms the client sent. */
function accepts(
  filter: ListenFilter,
  resources: Map<string, Set<string>>,
  change: McpChange,
): boolean {
  switch (change.type) {
    case 'tools':
      return filter.toolsListChanged === true;
    case 'prompts':
      return filter.promptsListChanged === true;
    case 'resources':
      return filter.resourcesListChanged === true;
    case 'resource':
      return resources.has(change.key);
  }
}

/** The notification a change becomes. */
export function changeNotification(change: McpChange): JsonRpcNotification {
  switch (change.type) {
    case 'tools':
      return { jsonrpc: '2.0', method: 'notifications/tools/list_changed' };
    case 'prompts':
      return { jsonrpc: '2.0', method: 'notifications/prompts/list_changed' };
    case 'resources':
      return { jsonrpc: '2.0', method: 'notifications/resources/list_changed' };
    case 'resource':
      return {
        jsonrpc: '2.0',
        method: 'notifications/resources/updated',
        params: { uri: change.uri },
      };
  }
}

function stamp(note: JsonRpcNotification, id: RequestId): JsonRpcNotification {
  return {
    jsonrpc: '2.0',
    method: note.method,
    params: {
      ...note.params,
      _meta: { ...(note.params?._meta as JsonObject | undefined), [META.subscriptionId]: id },
    },
  };
}

/**
 * Opens one subscription: sends the acknowledgement (the honored filter), then each change
 * it accepts, stamped with its subscription id (the request's id). Returns the unsubscribe.
 */
export function openSubscription(
  id: RequestId,
  honored: ListenFilter,
  notifier: McpNotifier,
  send: (note: JsonRpcNotification) => void,
  keyOf: (uri: string) => string = decodedKey,
): () => void {
  send(
    stamp(
      {
        jsonrpc: '2.0',
        method: 'notifications/subscriptions/acknowledged',
        params: { notifications: honored },
      },
      id,
    ),
  );

  if (Object.keys(honored).length === 0) return () => {};

  // Matched fully decoded, so `https://example.com/` and `notes://secre%74` hear
  // `resourceUpdated('https://example.com')` and `('notes://secret')`; each notification names the
  // URI as the client subscribed to it, once per spelling it used.
  const resources = new Map<string, Set<string>>();

  // Under the resource it reads (`notes://open` for `notes://open?v=1`) and under itself, so an
  // update named either way is heard.
  for (const uri of honored.resourceSubscriptions ?? [])
    for (const key of new Set([keyOf(uri), decodedKey(uri)]))
      resources.set(key, (resources.get(key) ?? new Set()).add(uri));

  return notifier.subscribe((change) => {
    if (!accepts(honored, resources, change)) return;

    if (change.type !== 'resource') return send(stamp(changeNotification(change), id));

    for (const uri of resources.get(change.key)!)
      send(stamp(changeNotification({ ...change, uri }), id));
  });
}

/** The result that ends a subscription gracefully (the server is shutting down). */
export function subscriptionEnd(id: RequestId, serverInfo: JsonObject): JsonObject {
  return {
    jsonrpc: '2.0',
    id,
    result: {
      resultType: 'complete',
      _meta: { [META.subscriptionId]: id, [META.serverInfo]: serverInfo },
    },
  };
}
