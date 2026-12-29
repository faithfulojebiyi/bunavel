import type {
  CallToolResult,
  GetPromptResult,
  InputRequests,
  InputResponses,
  JsonObject,
  JsonRpcNotification,
  ReadResourceResult,
} from '../interfaces/protocol.interface';
import { LEGACY_VERSIONS, MODERN_VERSION } from '../mcp.constants';
import { scanParamHeaders } from '../utils/param-headers';
import { callWithInput } from './call-with-input';
import { readMessages } from './read-messages';
import { requestHeaders, withEnvelope, type ToolHeaders } from './request-parts';
import {
  McpTestError,
  type McpTestClientOptions,
  type McpTestRequestOptions,
  type McpTestResponse,
  type McpTestTarget,
} from './mcp-test-types';
import { McpTestSubscription } from './mcp-test-subscription';

/**
 * An MCP client for tests: drives an app's endpoint through `app.handle()` (no port) or a
 * URL, in either era, and reads JSON and SSE answers alike.
 *
 *   const mcp = await McpTestClient.create(app);
 *   expect((await mcp.callTool('add', { a: 1, b: 2 })).structuredContent).toEqual({ sum: 3 });
 */
export class McpTestClient {
  private nextId = 1;
  private readonly toolHeaders: ToolHeaders = new Map();
  /** The revision requests speak: 2026-07-28, or what `initialize` negotiated. */
  protocolVersion: string;
  /** The `initialize` result (legacy) or the `server/discover` one (modern), once fetched. */
  serverInfo: JsonObject | undefined;

  private constructor(
    private readonly target: McpTestTarget,
    readonly options: McpTestClientOptions,
  ) {
    this.protocolVersion =
      options.era === 'legacy' ? (options.protocolVersion ?? LEGACY_VERSIONS[0]!) : MODERN_VERSION;
  }

  /** A client for `target`; a legacy one has run its `initialize` handshake. */
  static async create(
    target: McpTestTarget,
    options: McpTestClientOptions = {},
  ): Promise<McpTestClient> {
    const client = new McpTestClient(target, options);

    if (options.era === 'legacy') {
      const init = await client.request('initialize', {
        protocolVersion: client.protocolVersion,
        capabilities: options.capabilities ?? {},
        clientInfo: options.clientInfo ?? { name: 'bunavel-test', version: '0.0.0' },
      });

      client.protocolVersion = String(init.protocolVersion);
      client.serverInfo = init;
      await client.notify('notifications/initialized');
    }

    return client;
  }

  get modern(): boolean {
    return this.options.era !== 'legacy';
  }

  /** Posts a JSON-RPC body as is, with the client's headers and `extra`. */
  async post(body: unknown, extra: Record<string, string> = {}): Promise<Response> {
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...this.options.headers,
      ...extra,
    };
    const init: RequestInit = { method: 'POST', headers, body: JSON.stringify(body) };
    const path = this.options.path ?? '/mcp';

    return typeof this.target === 'string'
      ? fetch(new URL(path, this.target), init)
      : this.target.handle(path, init);
  }

  private headersFor(method: string, params: JsonObject): Record<string, string> {
    return requestHeaders(this.modern, this.protocolVersion, method, params, this.toolHeaders);
  }

  private withEnvelope(params: JsonObject, progressToken?: string | number): JsonObject {
    return withEnvelope(this.modern, this.protocolVersion, this.options, params, progressToken);
  }

  /** Sends a request; throws McpTestError for an error answer. */
  async send<T = JsonObject>(
    method: string,
    params: JsonObject = {},
    options: McpTestRequestOptions = {},
  ): Promise<McpTestResponse<T>> {
    const id = this.nextId++;
    const body = {
      jsonrpc: '2.0',
      id,
      method,
      params: this.withEnvelope(params, options.progressToken),
    };
    const res = await this.post(body, { ...this.headersFor(method, params), ...options.headers });
    const messages = await readMessages(res);
    const notifications = messages.filter((m) => !('id' in m)) as unknown as JsonRpcNotification[];
    const answer = messages.find((m) => m.id === id || m.id === null);

    if (!answer)
      throw new McpTestError(
        -1,
        `no JSON-RPC response (HTTP ${res.status})`,
        undefined,
        res.status,
      );

    if (answer.error) {
      const { code, message, data } = answer.error as {
        code: number;
        message: string;
        data?: unknown;
      };

      throw new McpTestError(code, message, data, res.status);
    }

    return { result: answer.result as T, notifications, status: res.status, headers: res.headers };
  }

  /** Sends a request and returns its result. */
  async request<T = JsonObject>(
    method: string,
    params: JsonObject = {},
    options?: McpTestRequestOptions,
  ): Promise<T> {
    return (await this.send<T>(method, params, options)).result;
  }

  /** Sends a notification. */
  async notify(method: string, params?: JsonObject): Promise<Response> {
    return this.post(
      { jsonrpc: '2.0', method, ...(params && { params }) },
      { 'mcp-protocol-version': this.protocolVersion, 'mcp-method': method },
    );
  }

  discover(): Promise<JsonObject> {
    return this.request('server/discover');
  }

  /** Lists every tool (following pages), and remembers their `x-mcp-header` declarations. */
  async listTools(): Promise<JsonObject[]> {
    const tools = await this.all('tools/list', 'tools');

    for (const tool of tools)
      this.toolHeaders.set(
        String(tool.name),
        scanParamHeaders((tool.inputSchema ?? {}) as Record<string, unknown>, String(tool.name)),
      );

    return tools;
  }

  /** Calls a tool, sending the `Mcp-Param-*` headers it declares (looked up once if unknown). */
  async callTool(
    name: string,
    args: Record<string, unknown> = {},
    options?: McpTestRequestOptions,
  ): Promise<CallToolResult & JsonObject> {
    await this.knowHeaders(name);

    return this.request('tools/call', { name, arguments: args }, options);
  }

  /** The tool's header declarations, from tools/list; a failed lookup is the call's to report. */
  private async knowHeaders(name: string): Promise<void> {
    if (this.modern && !this.toolHeaders.has(name)) await this.listTools().catch(() => {});
  }

  /**
   * Calls a tool through multi round-trip requests: `answer` gets each `inputRequests` the
   * tool sends and returns the responses, until a complete result.
   */
  async callToolWithInput(
    name: string,
    args: Record<string, unknown>,
    answer: (requests: InputRequests) => InputResponses | Promise<InputResponses>,
    maxRounds = 10,
  ): Promise<CallToolResult & JsonObject> {
    await this.knowHeaders(name);

    return callWithInput(
      (params) => this.request<JsonObject>('tools/call', params),
      name,
      args,
      answer,
      maxRounds,
    );
  }

  listResources(): Promise<JsonObject[]> {
    return this.all('resources/list', 'resources');
  }

  listResourceTemplates(): Promise<JsonObject[]> {
    return this.all('resources/templates/list', 'resourceTemplates');
  }

  readResource(uri: string): Promise<ReadResourceResult & JsonObject> {
    return this.request('resources/read', { uri });
  }

  listPrompts(): Promise<JsonObject[]> {
    return this.all('prompts/list', 'prompts');
  }

  getPrompt(
    name: string,
    args: Record<string, string> = {},
  ): Promise<GetPromptResult & JsonObject> {
    return this.request('prompts/get', { name, arguments: args });
  }

  /** `completion/complete` for a prompt (`{ prompt }`) or a resource template (`{ resourceTemplate }`). */
  async complete(
    ref: { prompt: string } | { resourceTemplate: string },
    argument: { name: string; value: string },
    context?: Record<string, string>,
  ): Promise<{ values: string[]; total?: number; hasMore?: boolean }> {
    const wire =
      'prompt' in ref
        ? { type: 'ref/prompt', name: ref.prompt }
        : { type: 'ref/resource', uri: ref.resourceTemplate };
    const result = await this.request<{
      completion: { values: string[]; total?: number; hasMore?: boolean };
    }>('completion/complete', {
      ref: wire,
      argument,
      ...(context && { context: { arguments: context } }),
    });

    return result.completion;
  }

  private async all(method: string, key: string): Promise<JsonObject[]> {
    const items: JsonObject[] = [];
    let cursor: unknown;

    do {
      const page = await this.request<JsonObject>(
        method,
        cursor === undefined ? {} : { cursor: cursor as string },
      );

      items.push(...((page[key] as JsonObject[]) ?? []));
      cursor = page.nextCursor;
    } while (cursor !== undefined);

    return items;
  }

  /**
   * Opens a `subscriptions/listen` stream (2026-07-28). `next()` resolves with the next
   * notification (the acknowledgement first); `close()` ends it.
   */
  async listen(notifications: JsonObject): Promise<McpTestSubscription> {
    const id = this.nextId++;
    const controller = new AbortController();
    const body = {
      jsonrpc: '2.0',
      id,
      method: 'subscriptions/listen',
      params: this.withEnvelope({ notifications }),
    };
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...this.options.headers,
      ...this.headersFor('subscriptions/listen', {}),
    };
    const init: RequestInit = {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
    };
    const path = this.options.path ?? '/mcp';
    const res =
      typeof this.target === 'string'
        ? await fetch(new URL(path, this.target), init)
        : await this.target.handle(new Request(new URL(path, 'http://localhost').href, init));

    return new McpTestSubscription(res, controller);
  }
}
