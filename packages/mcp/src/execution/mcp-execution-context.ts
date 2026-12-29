import type { RequestScope } from '@bunavel/core';
import { abortFor, CallAbort } from '@bunavel/core/internal';
import type { Context, RouteInfo, User } from '@bunavel/http';
import type { AuthInfo } from '../interfaces/auth-info.interface';
import type { McpEra, McpServing, McpTransport } from '../interfaces/mcp-serving.interface';
import type {
  ClientCapabilities,
  Implementation,
  InputRequests,
  InputRequiredResult,
  InputResponse,
  InputResponses,
  LoggingLevel,
  RequestId,
} from '../interfaces/protocol.interface';
import {
  hasCapability,
  type InputRequiredContext,
  inputRequiredResult,
  stateBinding,
  verifiedState,
} from './input-required';
import type { McpCall } from './mcp-call';
import { logNotification, progressNotification } from './call-notifications';
import type { McpCallKind, PrimitiveInfo } from './primitive-info';

export type { McpCallKind, PrimitiveInfo } from './primitive-info';

declare module '@bunavel/http' {
  interface EnhancerContexts {
    mcp: McpExecutionContext;
  }
}

/**
 * The second argument of every tool, resource and prompt method, and what guards,
 * interceptors and filters get on them. It reads like an HTTP Context where it can (`user`,
 * `headers`, `state`, `route.metadata`), so a guard written for routes (a role check, a
 * bearer-token check) works on MCP calls unchanged.
 *
 *   class ScopesGuard implements CanActivate<McpExecutionContext> {
 *     canActivate(ctx: McpExecutionContext) { return ctx.authInfo?.scopes.includes('notes:write') ?? false; }
 *   }
 */
export class McpExecutionContext<TInput = Record<string, unknown>> {
  /** @internal */
  declare _call: CallAbort | undefined;
  /** @internal The handler the pipeline calls (see markHandler). */
  declare _handlerSelf: object | undefined;
  /** @internal */
  declare _handlerKey: string | symbol | undefined;
  /**
   * @internal What a primitive's guarded step runs (a completer), given the provider instance
   * (undefined for primitives registered at runtime).
   */
  declare _run: ((instance: object | undefined) => unknown) | undefined;
  /** @internal Validates the arguments: run in the pipeline after guards and interceptors. */
  declare _prepare: (() => Promise<void>) | undefined;

  constructor(
    /** @internal */
    readonly _mcp: McpCall,
    /** @internal */
    readonly _info: PrimitiveInfo,
    /**
     * The arguments (tools, prompts): as sent while guards and interceptors run, validated by
     * the time the method runs. For resource templates, the URI's variables; `{}` for a fixed
     * resource.
     */
    readonly input: TInput,
    /** The URI being read, for resources. */
    readonly uri?: URL,
  ) {}

  /** Always `'mcp'`: tells it apart from an HTTP Context, an RpcContext or a GraphQL one. */
  getType(): 'mcp' {
    return 'mcp';
  }

  /** The context an enhancer received, as an McpExecutionContext. Throws for any other. */
  static create(ctx: unknown): McpExecutionContext {
    if (ctx instanceof McpExecutionContext) return ctx;

    throw new TypeError('McpExecutionContext.create(): not an MCP call');
  }

  get kind(): McpCallKind {
    return this._info.kind;
  }

  /** The tool or prompt name, or the resource's name. */
  get name(): string {
    return this._info.name;
  }

  /**
   * The primitive, as guards read a route: `controller` is the provider class, `handler` the
   * method, `method` `TOOL`, `RESOURCE` or `PROMPT`, `path` like `tools/add_note`, and
   * `metadata` what @SetMetadata() (and decorators built on it, such as @Roles()) put there.
   */
  get route(): RouteInfo {
    return this._info.route;
  }

  /** The JSON-RPC request id. */
  get requestId(): RequestId {
    return this._mcp.id;
  }

  get serving(): McpServing {
    return this._mcp.serving;
  }

  get transport(): McpTransport {
    return this._mcp.serving.transport;
  }

  get era(): McpEra {
    return this._mcp.serving.era;
  }

  /** The protocol revision of the request, e.g. `2026-07-28`. */
  get protocolVersion(): string {
    return this._mcp.serving.protocolVersion;
  }

  /** The client's self-reported identity. For display and logs, never for decisions. */
  get clientInfo(): Implementation | undefined {
    return this._mcp.serving.clientInfo;
  }

  get clientCapabilities(): ClientCapabilities {
    return this._mcp.serving.clientCapabilities;
  }

  /** The verified access token, with the module's `auth` option (HTTP only). */
  get authInfo(): AuthInfo | undefined {
    return this._mcp.serving.authInfo;
  }

  /** The request's HTTP Context (HTTP only): what middleware set on it, cookies, `ip()`. */
  get http(): Context | undefined {
    return this._mcp.serving.http;
  }

  get req(): Request | undefined {
    return this._mcp.serving.http?.req;
  }

  /** The HTTP request's headers; empty over stdio. */
  get headers(): Headers {
    return this._mcp.serving.http?.req.headers ?? new Headers();
  }

  /** The request's user: the HTTP Context's (set by middleware or a guard), or the call's over stdio. */
  get user(): User | undefined {
    const http = this._mcp.serving.http;

    return http ? http.user : this._mcp.user;
  }

  set user(user: User | undefined) {
    const http = this._mcp.serving.http;

    if (http) http.user = user;
    else this._mcp.user = user;
  }

  /** The request's state bag. */
  get state(): Map<unknown, unknown> {
    const http = this._mcp.serving.http;

    return http ? http.state : (this._mcp.state ??= new Map());
  }

  /**
   * This call's signal: aborts when the client cancels the request (closes the HTTP stream,
   * or sends notifications/cancelled over stdio), when an interceptor's `next({ signal })`
   * aborts, or when a `@Timeout` gives up. Pass it to fetch() and drivers.
   */
  get signal(): AbortSignal {
    return abortFor(this, this._callAbort()).signal;
  }

  get aborted(): boolean {
    const call = this._call;

    return call ? abortFor(this, call).aborted : this._mcp.signal.aborted;
  }

  throwIfAborted(): void {
    const call = this._call;

    if (call) abortFor(this, call).throwIfAborted();
    else this._mcp.signal.throwIfAborted();
  }

  /** @internal */
  get _baseSignal(): AbortSignal {
    return this._mcp.signal;
  }

  /** @internal */
  _callAbort(): CallAbort {
    return (this._call ??= new CallAbort(this._mcp.signal));
  }

  /**
   * @internal Work an abort left running holds the HTTP request (and its RequestScope), or over
   * stdio the request's own holder, which its scope waits for.
   */
  _holder(): CallAbort {
    return this._mcp.serving.http?._callAbort() ?? this._mcp.holder ?? this._callAbort();
  }

  /** @internal */
  get _scope(): RequestScope | undefined {
    return this._mcp.scope;
  }

  /**
   * Sends a progress notification, if the client asked for progress (its request carries a
   * `progressToken`); does nothing otherwise. `progress` must grow from one call to the next.
   */
  reportProgress(progress: number, total?: number, message?: string): void {
    const note = this.aborted
      ? undefined
      : progressNotification(this._mcp, progress, total, message);

    if (note) this._mcp.notify(note);
  }

  /**
   * Sends a log notification on this request's response stream, when the client asked for
   * logs at this level or below (2026-07-28 `io.modelcontextprotocol/logLevel`). Logging is
   * deprecated in 2026-07-28; prefer your own logger.
   */
  log(level: LoggingLevel, data: unknown, logger?: string): void {
    const note = this.aborted ? undefined : logNotification(this._mcp, level, data, logger);

    if (note) this._mcp.notify(note);
  }

  /** The answers to an earlier `inputRequired()` result, on the client's retry (2026-07-28). */
  get inputResponses(): InputResponses | undefined {
    const value = this._mcp.params.inputResponses;

    return typeof value === 'object' && value !== null ? (value as InputResponses) : undefined;
  }

  /** One answer to an earlier `inputRequired()`, by its key. */
  inputResponse<T extends InputResponse = InputResponse>(key: string): T | undefined {
    return this.inputResponses?.[key] as T | undefined;
  }

  /** Whether the client declared `capability` on this request, e.g. `'elicitation'`, `'elicitation.url'`. */
  hasClientCapability(capability: string): boolean {
    return hasCapability(this.clientCapabilities, capability);
  }

  /**
   * An interim result asking the client for more input (multi round-trip requests,
   * 2026-07-28): it gathers `inputRequests` (elicitation, sampling, roots; see McpInput) and
   * retries the call with `inputResponses`, and `state` comes back as `requestState()`.
   * Return it from a tool, resource or prompt. Throws MissingRequiredClientCapability (-32021)
   * for a request the client did not declare support for.
   *
   *   const answer = ctx.inputResponse<ElicitResult>('confirm');
   *   if (!answer) return ctx.inputRequired({ inputRequests: { confirm: McpInput.elicit('Book it?', schema) } });
   */
  inputRequired(request: { inputRequests?: InputRequests; state?: unknown }): InputRequiredResult {
    return inputRequiredResult(this.inputContext(), request);
  }

  /**
   * The state an earlier `inputRequired({ state })` sent, verified: undefined on a first
   * call. Throws InvalidParams when it was tampered with, expired, or issued for another
   * request or principal. Needs the module's `requestStateSecret`.
   */
  requestState<T = unknown>(): T | undefined {
    return verifiedState(this.inputContext(), this._mcp.params.requestState) as T | undefined;
  }

  /** The raw `requestState` the client echoed back, unverified. */
  get rawRequestState(): string | undefined {
    const raw = this._mcp.params.requestState;

    return typeof raw === 'string' ? raw : undefined;
  }

  private inputContext(): InputRequiredContext {
    return {
      name: this.name,
      era: this.era,
      protocolVersion: this.protocolVersion,
      clientCapabilities: this.clientCapabilities,
      signer: this._info.signer,
      binding: () =>
        stateBinding(this._mcp.method, this.uri?.href ?? this.name, this.authInfo, this.user),
    };
  }
}
