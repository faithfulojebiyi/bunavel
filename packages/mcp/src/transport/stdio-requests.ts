import type { McpServing } from '../interfaces/mcp-serving.interface';
import type { RouteInfo } from '@bunavel/http';
import type {
  JsonObject,
  JsonRpcNotification,
  JsonRpcRequest,
  RequestId,
} from '../interfaces/protocol.interface';
import type { McpNotifier } from '../mcp-notifier';
import { ErrorCode } from '../protocol/error-codes';
import { findResource, resourceKey } from '../protocol/handlers/read-resource';
import { jsonText } from '../protocol/json-text';
import { errorMessage } from '../protocol/jsonrpc';
import {
  honoredSubset,
  INVALID_FILTER,
  openSubscription,
  parseListenFilter,
  subscriptionEnd,
  visibleSubset,
} from '../protocol/listen';
import type { McpDispatcher } from '../protocol/mcp-dispatcher';
import { serverClosing } from '../protocol/mcp-error';
import type { McpView } from '../registry/mcp-view';
import { causedByAbort, SERVER_CLOSING, settledUnlessAborted } from '../utils/settled-within';
import { legacyResourceRequest, type LegacyState } from './stdio-session';

/** What the stdio request handlers share with their McpStdio session. */
export interface StdioDeps {
  dispatcher: McpDispatcher;
  notifier: McpNotifier;
  /** Open `subscriptions/listen` streams, by request id: each ends with its function. */
  listens: Map<RequestId, (graceful: boolean) => void>;
  /** Runs subscribe and unsubscribe one after another (see serially). */
  inOrder: <T>(task: () => Promise<T>, signal: AbortSignal) => Promise<T>;
  send: (message: JsonObject | JsonRpcNotification) => void;
  /** The 2025-era session state, made on first use. */
  legacy: () => LegacyState;
}

/** Reports an abandoned view's late failure, unless the abort caused it. */
const reportUnlessAborted = (deps: StdioDeps, signal: AbortSignal) => (error: unknown) => {
  if (!causedByAbort(error, signal.reason)) deps.dispatcher.report(error);
};

/**
 * 2025-era `resources/subscribe` and `resources/unsubscribe`; true when it was one (answered,
 * or cancelled unanswered: legacyResources answers the server's close). Only URIs this
 * session's view can read (`filter`) are subscribed to.
 */
export async function stdioResources(
  deps: StdioDeps,
  request: JsonRpcRequest,
  serving: McpServing,
  reply: (message: JsonObject) => void,
  signal?: AbortSignal,
): Promise<boolean> {
  const { method } = request;

  if (method !== 'resources/subscribe' && method !== 'resources/unsubscribe') return false;

  // Cancelled before its turn, or while its view was worked out: no effect, no answer here.
  if (signal?.aborted) return true;

  let view: McpView | undefined;

  try {
    // Subscribe resolves the URI (what it reads, and whether it may); unsubscribe drops it as
    // sent, in any spelling, and needs no view.
    // A cancel doesn't wait for a slow `filter` (nor do the requests queued behind this one).
    if (method === 'resources/subscribe') {
      const viewing = () => deps.dispatcher.view(serving);

      view = await (signal
        ? settledUnlessAborted(viewing, signal, reportUnlessAborted(deps, signal))
        : viewing());
    }
  } catch (error) {
    // Abandoned on an abort (the filter's own failure, if it comes later, is still reported).
    if (signal?.aborted && causedByAbort(error, signal.reason)) return true;

    deps.dispatcher.report(error);

    // Cancelled meanwhile: a client's cancel gets no answer, the close is answered by the caller.
    if (!signal?.aborted)
      reply(errorMessage(request.id, ErrorCode.InternalError, 'Internal server error'));

    return true;
  }

  if (signal?.aborted) return true;

  return legacyResourceRequest(request, {
    offered:
      deps.dispatcher.capabilities({ era: 'legacy', transport: 'stdio' }).resources !== undefined,
    visible: (uri) =>
      method === 'resources/unsubscribe' ||
      !view ||
      (URL.canParse(uri) && findResource(view, uri) !== undefined),
    keyOf: (uri) => resourceKey(view, uri),
    state: deps.legacy,
    reply,
  });
}

export async function stdioListen(
  deps: StdioDeps,
  request: JsonRpcRequest,
  serving: McpServing,
  reply: (message: JsonObject) => void,
): Promise<void> {
  const filter = parseListenFilter(request.params ?? {});

  if (!filter) return reply(errorMessage(request.id, ErrorCode.InvalidParams, INVALID_FILTER));

  const id = request.id;
  let off: (() => void) | undefined;
  // Ended (cancelled or closed) while the view is worked out: a slow `filter` isn't waited for.
  const ended = new AbortController();

  const end = (graceful: boolean) => {
    if (deps.listens.get(id) !== end) return;

    deps.listens.delete(id);
    ended.abort();
    off?.();

    if (graceful)
      deps.send(subscriptionEnd(id, deps.dispatcher.serverInfo as unknown as JsonObject));
  };

  // Held while the view is worked out, so the id stays taken and close() can end it.
  deps.listens.set(id, end);

  let honored: ReturnType<typeof visibleSubset>;
  let view: McpView;

  try {
    const caps = deps.dispatcher.capabilities(serving);

    view = await settledUnlessAborted(
      () => deps.dispatcher.view(serving),
      ended.signal,
      reportUnlessAborted(deps, ended.signal),
    );
    honored = visibleSubset(honoredSubset(filter, caps), view, serving.authInfo);
  } catch (error) {
    if (!(ended.signal.aborted && causedByAbort(error, ended.signal.reason)))
      deps.dispatcher.report(error);

    // Cancelled or closed meanwhile (the id may already be another listen's): no answer.
    if (deps.listens.get(id) !== end) return;

    deps.listens.delete(id);

    return reply(errorMessage(id, ErrorCode.InternalError, 'Internal server error'));
  }

  // Cancelled or closed meanwhile.
  if (deps.listens.get(id) !== end) return;

  off = openSubscription(
    id,
    honored,
    deps.notifier,
    (note) => deps.send(note),
    (uri) => resourceKey(view, uri),
  );
}

/** What a held-work warning names for a stdio request. */
export function stdioRoute(method: string): RouteInfo {
  return {
    controller: stdioRoute,
    handler: 'stdio',
    method: 'MCP',
    path: `stdio ${method}`,
    metadata: new Map(),
  };
}

/** Ends every subscription with its final result, even if writing another's failed. */
export function endListens(
  listens: Map<RequestId, (graceful: boolean) => void>,
  report: (error: unknown) => void,
): void {
  for (const end of listens.values())
    try {
      end(true);
    } catch (error) {
      report(error);
    }
}

/** A JSON-RPC batch (2025-03-26): the answers together, as one array. */
export async function stdioBatch(
  messages: unknown[],
  io: {
    one: (message: unknown, reply: (answer: JsonObject) => void) => Promise<void> | undefined;
    report: (error: unknown) => void;
    send: (message: JsonObject) => void;
    write: (text: string) => void;
  },
): Promise<void> {
  if (messages.length === 0)
    return io.send(errorMessage(null, ErrorCode.InvalidRequest, 'Invalid Request'));

  const answers: string[] = [];

  const collect = (answer: JsonObject) => {
    const text = jsonText(answer, io.report);

    if (text !== undefined) answers.push(text);
  };

  await Promise.all(messages.map((m) => io.one(m, collect)));

  if (answers.length > 0) io.write(`[${answers.join(',')}]\n`);
}

/** The 2025-era requests answered in the order they came (each awaits the view). */
const ORDERED = new Set(['resources/subscribe', 'resources/unsubscribe']);

/**
 * A 2025-era resources request (true when it was one, answered or cancelled): subscribe and
 * unsubscribe run in the order they came, through `inOrder`. One the server's close cancelled
 * is still answered.
 */
export async function legacyResources(
  deps: StdioDeps,
  request: JsonRpcRequest,
  serving: McpServing,
  reply: (message: JsonObject) => void,
  controller: AbortController,
): Promise<boolean> {
  let answered = false;

  const answer = (message: JsonObject) => {
    answered = true;
    reply(message);
  };

  const run = () => stdioResources(deps, request, serving, answer, controller.signal);
  const handled = await (ORDERED.has(request.method)
    ? deps.inOrder(run, controller.signal)
    : run());

  if (handled && !answered) answerClosing(request, controller, reply);

  return handled;
}

/**
 * A request cancelled before it ran (dropped from `inflight`): a client's cancel gets no
 * answer, the server's close does (as a running request's does), so the client isn't left
 * waiting.
 */
export function answerClosing(
  request: JsonRpcRequest,
  controller: AbortController,
  reply: (message: JsonObject) => void,
  inflight?: Map<RequestId, AbortController>,
): void {
  inflight?.delete(request.id);

  if (controller.signal.reason === SERVER_CLOSING)
    reply(errorMessage(request.id, ErrorCode.InternalError, serverClosing().message));
}
