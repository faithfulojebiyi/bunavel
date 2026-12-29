import { inject, RequestScope } from '@bunavel/core';
import { CallAbort } from '@bunavel/core/internal';
import { GlobalEnhancers } from '@bunavel/http/internal';
import type {
  JsonObject,
  JsonRpcNotification,
  JsonRpcRequest,
  RequestId,
} from '../interfaces/protocol.interface';
import { McpNotifier } from '../mcp-notifier';
import { McpRegistry } from '../mcp-registry';
import { ErrorCode } from '../protocol/error-codes';
import { jsonText } from '../protocol/json-text';
import { errorMessage, idOf, isNotification, isRequest, isResponse } from '../protocol/jsonrpc';
import { McpDispatcher } from '../protocol/mcp-dispatcher';
import { createCall, respond } from './run-call';
import { SERVER_CLOSING, serially, settledWithin, shutdownCap } from '../utils/settled-within';
import {
  endListens,
  type StdioDeps,
  stdioBatch,
  stdioListen,
  legacyResources,
  stdioRoute,
} from './stdio-requests';
import {
  legacyServing,
  legacySession,
  type LegacyState,
  readLines,
  stdioNotification,
  stdioServing,
  stdoutWriter,
} from './stdio-session';

/** Where a stdio server reads and writes: the process's stdin and stdout by default. */
export interface McpStdioIo {
  /** Newline-delimited JSON-RPC messages in. */
  input?: ReadableStream<Uint8Array>;
  /** Writes one line out (a JSON-RPC message, with its trailing newline). */
  write?: (line: string) => void;
}

/**
 * Serves MCP over stdio: newline-delimited JSON-RPC on stdin and stdout, for clients that
 * start the server as a subprocess (desktop apps, IDEs, CLIs). Both eras: a message with a
 * 2026-07-28 `_meta` envelope stands alone, anything else follows the `initialize` handshake.
 *
 *   const app = await Bunavel.createApplicationContext(AppModule);
 *   await app.get(McpStdio).listen(); // resolves when stdin closes
 *
 * stdout carries the protocol: log to stderr (console.error), never console.log.
 */
export class McpStdio {
  private readonly dispatcher = inject(McpDispatcher);
  private readonly registry = inject(McpRegistry);
  private readonly notifier = inject(McpNotifier);
  private readonly globals = inject(GlobalEnhancers);
  private readonly settling = new Set<Promise<void>>();
  private closed = false;
  private closing = Promise.withResolvers<void>();
  private readonly inOrder = serially();
  private inflight = new Map<RequestId, AbortController>();
  private readonly listens = new Map<RequestId, (graceful: boolean) => void>();
  private legacy: LegacyState | undefined;
  private write: (line: string) => void = () => {};
  private offLegacy: (() => void) | undefined;
  private stopReading: (() => void) | undefined;
  private pending = new Set<Promise<unknown>>();

  /** Reads messages until the input ends (or close()), answering each. */
  async listen(io: McpStdioIo = {}): Promise<void> {
    // A new session (nothing carries over), reset before the first await so a close() stays.
    this.closed = false;
    this.closing = Promise.withResolvers<void>();
    this.legacy = undefined;
    this.inflight = new Map();
    this.pending = new Set();
    await this.registry.ensureExplored();

    if (this.closed) return;

    const input = io.input ?? (Bun.stdin.stream() as ReadableStream<Uint8Array>);
    const out = io.write ? { write: io.write, flush: async () => {} } : stdoutWriter();
    const reader = input.getReader();

    this.write = out.write;
    this.stopReading = () => void reader.cancel().catch(() => {});

    try {
      await readLines(reader, (line) => this.receive(line));

      // The input ended: answer what was read (capped after close()), close, then flush.
      while (this.pending.size > 0 && !this.closed)
        await Promise.race([Promise.allSettled(this.pending), this.closing.promise]);

      if (this.closed) await settledWithin(this.pending, shutdownCap(this.globals.shutdownTimeout));
    } finally {
      this.close();
      await out.flush();
    }
  }

  /** The app is shutting down: subscriptions end with their final result, calls are aborted. */
  async beforeApplicationShutdown(): Promise<void> {
    this.close();
    // Calls finish before the app's shutdown hooks close what they use (within shutdownTimeout).
    await settledWithin(this.settling, shutdownCap(this.globals.shutdownTimeout));
  }

  /** Stops reading, cancels what is in flight and ends subscriptions with their final result. */
  close(): void {
    this.closed = true;
    this.closing.resolve();
    this.stopReading?.();
    this.stopReading = undefined;

    for (const controller of this.inflight.values()) controller.abort(SERVER_CLOSING);

    endListens(this.listens, this.dispatcher.report);

    this.offLegacy?.();
    this.offLegacy = undefined;
  }

  /** Writes `message` through `write`: a request's session's writer, by default the current one. */
  private send(message: JsonObject | JsonRpcNotification, write = this.write): void {
    const text = jsonText(message, this.dispatcher.report);

    if (text !== undefined) write(`${text}\n`);
  }

  private receive(line: string): void {
    // A line still buffered when close() stopped reading is not run during teardown.
    if (this.closed) return;

    let message: unknown;

    try {
      message = JSON.parse(line);
    } catch {
      return this.send(errorMessage(null, ErrorCode.ParseError, 'Parse error'));
    }

    // Answers go to this session's writer, even once a later listen() replaced it.
    const write = this.write;

    if (Array.isArray(message)) this.track(this.batch(message, write));
    else this.one(message, (m) => this.send(m, write));
  }

  /** One message; its answer, if any, goes to `reply`. */
  private one(message: unknown, reply: (message: JsonObject) => void): Promise<void> | undefined {
    if (isRequest(message)) return this.track(this.request(message, reply));

    if (isNotification(message)) this.notification(message);
    else if (!isResponse(message))
      reply(errorMessage(idOf(message), ErrorCode.InvalidRequest, 'Invalid Request'));

    return undefined;
  }

  /** A JSON-RPC batch (2025-03-26): the answers together, as one array. */
  private batch(messages: unknown[], write: (line: string) => void): Promise<void> {
    return stdioBatch(messages, {
      one: (m, collect) => this.one(m, collect),
      report: this.dispatcher.report,
      send: (m) => this.send(m, write),
      write,
    });
  }

  /** Keeps `work` until it settles, so the end of the input waits; failures are reported. */
  private track(work: Promise<void>): Promise<void> {
    const settled: Promise<void> = work
      .catch((error: unknown) => this.dispatcher.report(error))
      .finally(() => this.pending.delete(settled));

    this.pending.add(settled);

    return settled;
  }

  private notification(note: JsonRpcNotification): void {
    stdioNotification(note, {
      inflight: this.inflight,
      listens: this.listens,
      legacy: this.legacy,
    });
  }

  private async request(
    request: JsonRpcRequest,
    reply: (message: JsonObject) => void,
  ): Promise<void> {
    const out = stdioServing(request, this.legacy);
    // This session's (a later listen() replaces both).
    const { write, inflight } = this;

    if ('error' in out) return reply(out.error);

    // An id still in use would make cancellation and cleanup hit the wrong request.
    if (inflight.has(request.id) || this.listens.has(request.id))
      return reply(
        errorMessage(request.id, ErrorCode.InvalidRequest, 'Invalid Request: id already in use'),
      );

    const { logLevel } = out;
    const controller = new AbortController();
    let serving = out.serving;

    if (serving.era === 'legacy') {
      if (request.method === 'initialize') {
        serving = legacyServing(serving, this.initialize(request));
      } else {
        // Held before the first await, so a second request with this id is refused.
        inflight.set(request.id, controller);

        try {
          if (await legacyResources(this.deps, request, serving, reply, controller))
            return void inflight.delete(request.id);
        } catch (error) {
          inflight.delete(request.id);
          throw error;
        }
      }
    } else if (request.method === 'subscriptions/listen') {
      return stdioListen(this.deps, request, serving, reply);
    }

    // Cancelled while its resources were looked up: nothing to run, nothing to answer.
    if (controller.signal.aborted) return void inflight.delete(request.id);

    const scope = this.registry.scoped ? new RequestScope(request) : undefined;
    const holder = new CallAbort(controller.signal);
    let answered = false;

    // Shutdown waits for this request from its start: its answer, then held work and its scope.
    const settled = Promise.withResolvers<void>();

    this.settling.add(settled.promise);
    inflight.set(request.id, controller);

    try {
      const call = createCall({
        serving,
        request,
        signal: controller.signal,
        // Nothing about a request is sent after its answer or its cancellation.
        notify: (note) => !answered && !controller.signal.aborted && this.send(note, write),
        logLevel,
        scope,
        holder,
      });
      const response = await respond(this.dispatcher, call);

      answered = true;

      // A client's cancel gets no response; the server's close does (result or cancellation).
      if (!controller.signal.aborted || controller.signal.reason === SERVER_CLOSING)
        reply(response);
    } finally {
      if (inflight.get(request.id) === controller) inflight.delete(request.id);

      // Work an abort left running still uses the scope: it ends once that settles (capped).
      this.globals.held.endWhenSettled({ _call: holder, route: stdioRoute(request.method) }, () => {
        void Promise.resolve(scope?.end()).finally(() => {
          this.settling.delete(settled.promise);
          settled.resolve();
        });
      });
    }
  }

  private initialize(request: JsonRpcRequest): LegacyState {
    this.offLegacy?.();

    const { state, off } = legacySession(request, this.notifier, (note) => this.send(note));

    // Keeps what was subscribed before it.
    for (const [uri, key] of this.legacy?.subscriptions ?? []) state.subscriptions.set(uri, key);

    this.offLegacy = off;

    return (this.legacy = state);
  }

  /** What the stdio request handlers share with this session. */
  private get deps(): StdioDeps {
    return {
      dispatcher: this.dispatcher,
      notifier: this.notifier,
      listens: this.listens,
      send: (message) => this.send(message),
      inOrder: this.inOrder,
      // Subscribing before `initialize` opens the session; updates flow once it is initialized.
      legacy: () => this.legacy ?? this.initialize({ jsonrpc: '2.0', id: 0, method: 'initialize' }),
    };
  }
}
