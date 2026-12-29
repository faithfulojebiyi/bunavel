import type { McpServing } from '../interfaces/mcp-serving.interface';
import type {
  ClientCapabilities,
  Implementation,
  JsonObject,
  JsonRpcNotification,
  JsonRpcRequest,
  LoggingLevel,
  RequestId,
} from '../interfaces/protocol.interface';
import { LEGACY_VERSIONS, MODERN_VERSIONS } from '../mcp.constants';
import { changeNotification } from '../protocol/listen';
import type { McpChange } from '../mcp-notifier';
import {
  envelopeMessage,
  hasEnvelopeClaim,
  readEnvelope,
  validateEnvelope,
} from '../protocol/envelope';
import { ErrorCode } from '../protocol/error-codes';
import type { McpNotifier } from '../mcp-notifier';
import { decodedKey } from '../utils/normalize-uri';
import { errorMessage, isPlainObject, metaOf } from '../protocol/jsonrpc';

/** What a 2025-era stdio connection negotiated in `initialize`. */
export interface LegacyState {
  protocolVersion: string;
  clientCapabilities: ClientCapabilities;
  clientInfo: Implementation | undefined;
  initialized: boolean;
  /** `resources/subscribe` URIs, each with the key it was subscribed on (see resourceKey). */
  subscriptions: Map<string, string>;
}

/** The serving of one stdio request, or the error answering it. */
export function stdioServing(
  request: JsonRpcRequest,
  legacy: LegacyState | undefined,
): { serving: McpServing; logLevel: LoggingLevel | undefined } | { error: JsonObject } {
  const meta = metaOf(request.params);

  if (hasEnvelopeClaim(meta)) {
    const issue = validateEnvelope(meta!)[0];

    if (issue)
      return {
        error: errorMessage(request.id, ErrorCode.InvalidParams, envelopeMessage(issue), {
          envelope: issue,
        }),
      };

    const envelope = readEnvelope(meta!);

    if (!MODERN_VERSIONS.includes(envelope.protocolVersion)) {
      const requested = envelope.protocolVersion;

      return {
        error: errorMessage(
          request.id,
          ErrorCode.UnsupportedProtocolVersion,
          `Unsupported protocol version: ${requested}`,
          {
            supported: [...MODERN_VERSIONS],
            requested,
          },
        ),
      };
    }

    return {
      serving: {
        era: 'modern',
        transport: 'stdio',
        protocolVersion: envelope.protocolVersion,
        clientCapabilities: envelope.clientCapabilities,
        ...(envelope.clientInfo && { clientInfo: envelope.clientInfo }),
      },
      logLevel: envelope.logLevel,
    };
  }

  return {
    serving: {
      era: 'legacy',
      transport: 'stdio',
      protocolVersion: legacy?.protocolVersion ?? LEGACY_VERSIONS[0]!,
      clientCapabilities: legacy?.clientCapabilities ?? {},
      ...(legacy?.clientInfo && { clientInfo: legacy.clientInfo }),
    },
    logLevel: undefined,
  };
}

/** The 2025-era state `initialize` sets up. */
export function legacyStateOf(request: JsonRpcRequest): LegacyState {
  const params = request.params ?? {};
  const asked = params.protocolVersion;

  return {
    protocolVersion:
      typeof asked === 'string' && LEGACY_VERSIONS.includes(asked) ? asked : LEGACY_VERSIONS[0]!,
    clientCapabilities: (isPlainObject(params.capabilities)
      ? params.capabilities
      : {}) as ClientCapabilities,
    clientInfo: isPlainObject(params.clientInfo)
      ? (params.clientInfo as unknown as Implementation)
      : undefined,
    initialized: false,
    subscriptions: new Map(),
  };
}

/**
 * What a 2025-era stdio client hears of a change: list changes, and an update for each URI it
 * subscribed to the resource under, named as it subscribed.
 */
export function legacyNotifications(state: LegacyState, change: McpChange): JsonRpcNotification[] {
  if (change.type !== 'resource') return [changeNotification(change)];

  return [...state.subscriptions]
    .filter(([uri, key]) => key === change.key || decodedKey(uri) === change.key)
    .map(([uri]) => changeNotification({ ...change, uri }));
}

/** The request id a `notifications/cancelled` names. */
export function cancelledId(note: JsonRpcNotification): RequestId | undefined {
  const id = note.params?.requestId;

  return typeof id === 'string' || typeof id === 'number' ? id : undefined;
}

/** Calls `onLine` for each non-blank newline-delimited line of `reader`, until it ends. */
export async function readLines(
  reader: { read(): Promise<{ done: boolean; value?: Uint8Array }> },
  onLine: (line: string) => void,
): Promise<void> {
  const decoder = new TextDecoder();
  let buffer = '';

  for (;;) {
    const { done, value } = await reader.read();

    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    let newline = buffer.indexOf('\n');

    while (newline !== -1) {
      const line = buffer.slice(0, newline).replace(/\r$/, '');

      buffer = buffer.slice(newline + 1);

      if (line.trim()) onLine(line);

      newline = buffer.indexOf('\n');
    }
  }

  buffer += decoder.decode();

  if (buffer.trim()) onLine(buffer);
}

/** Writes lines to the process's stdout, flushing each; `flush()` waits for what is pending. */
export function stdoutWriter(): { write: (line: string) => void; flush: () => Promise<void> } {
  const sink = Bun.stdout.writer();

  // The client may have gone away (EPIPE): a write it can't receive is dropped, never thrown.
  const flush = async () => {
    try {
      await sink.flush();
    } catch {}
  };

  return {
    write: (line) => {
      try {
        sink.write(line);
      } catch {}

      void flush();
    },
    flush,
  };
}

/**
 * A 2025-era `resources/subscribe` or `resources/unsubscribe`, answered through `reply`;
 * false for any other method. `visible` says whether the session may subscribe to a URI.
 */
export function legacyResourceRequest(
  request: JsonRpcRequest,
  session: {
    offered: boolean;
    visible: (uri: string) => boolean;
    /** What a subscription to `uri` is matched on (see resourceKey). */
    keyOf: (uri: string) => string;
    state: () => LegacyState;
    reply: (message: JsonObject) => void;
  },
): boolean {
  const { method } = request;
  const { reply } = session;

  if (method !== 'resources/subscribe' && method !== 'resources/unsubscribe') return false;

  const uri = request.params?.uri;

  if (!session.offered)
    reply(errorMessage(request.id, ErrorCode.MethodNotFound, 'Method not found'));
  else if (typeof uri !== 'string')
    reply(
      errorMessage(request.id, ErrorCode.InvalidParams, 'Invalid params: uri must be a string'),
    );
  else if (!session.visible(uri))
    reply(errorMessage(request.id, ErrorCode.InvalidParams, `Resource not found: ${uri}`, { uri }));
  else {
    const subs = session.state().subscriptions;

    // Subscribe stores the key it matches updates on; unsubscribe drops the URI in any spelling.
    if (method === 'resources/subscribe') subs.set(uri, session.keyOf(uri));
    else {
      const spelling = decodedKey(uri);

      for (const other of subs.keys()) if (decodedKey(other) === spelling) subs.delete(other);
    }

    reply({ jsonrpc: '2.0', id: request.id, result: {} });
  }

  return true;
}

/** What a 2025-era request is served as, once `initialize` set the session's state. */
export function legacyServing(serving: McpServing, state: LegacyState): McpServing {
  return {
    ...serving,
    protocolVersion: state.protocolVersion,
    clientCapabilities: state.clientCapabilities,
    ...(state.clientInfo && { clientInfo: state.clientInfo }),
  };
}

/** A 2025-era session from `initialize`: its state, and its notifications until `off()`. */
export function legacySession(
  request: JsonRpcRequest,
  notifier: McpNotifier,
  send: (note: JsonRpcNotification) => void,
): { state: LegacyState; off: () => void } {
  const state = legacyStateOf(request);
  const off = notifier.subscribe((change) => {
    if (state.initialized) for (const note of legacyNotifications(state, change)) send(note);
  });

  return { state, off };
}

/** A 2025-era or 2026 notification from the client: a cancellation, or `initialized`. */
export function stdioNotification(
  note: JsonRpcNotification,
  session: {
    inflight: Map<RequestId, AbortController>;
    listens: Map<RequestId, (graceful: boolean) => void>;
    legacy: LegacyState | undefined;
  },
): void {
  if (note.method === 'notifications/cancelled') {
    const id = cancelledId(note);

    if (id === undefined) return;

    session.inflight
      .get(id)
      ?.abort(new DOMException('The client cancelled the request', 'AbortError'));
    session.listens.get(id)?.(false);
  } else if (note.method === 'notifications/initialized' && session.legacy) {
    session.legacy.initialized = true;
  }
}
