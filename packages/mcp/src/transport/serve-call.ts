import { RequestScope } from '@bunavel/core';
import type { Context } from '@bunavel/http';
import { streamingScopes } from '@bunavel/http/internal';
import type { McpServing } from '../interfaces/mcp-serving.interface';
import type { JsonObject, JsonRpcRequest, LoggingLevel } from '../interfaces/protocol.interface';
import type { McpView } from '../registry/mcp-view';
import { exchange } from './http-exchange';
import type { McpHttpHandler } from './http-handler';
import { createCall, respond, statusOf } from './run-call';
import { noIdleTimeout } from './sse-writer';

/** One request in its own call, answered with JSON or SSE (see McpHttpHandler.serveCall). */
export async function serveCall(
  handler: McpHttpHandler,
  http: Context,
  serving: McpServing,
  request: JsonRpcRequest,
  view: McpView | undefined,
  logLevel?: LoggingLevel,
): Promise<Response> {
  const controller = new AbortController();
  const req = http.req;
  const abort = () => controller.abort(req.signal.reason);

  if (req.signal.aborted) abort();
  else req.signal.addEventListener('abort', abort, { once: true });

  const own =
    handler.registry.scoped && !http._scope ? (http._scope = new RequestScope(http)) : undefined;
  // A scope the middleware chain opened ends when the Response resolves: a streamed answer
  // takes it over, so it lasts until the method settles.
  const outer = handler.registry.scoped && !own ? http._scope : undefined;
  let settled = false;
  let takenOver = false;
  const modern = serving.era === 'modern';
  const mode = handler.mode;

  if (mode !== 'json') noIdleTimeout(http);

  const res = await exchange(
    async (notify) => {
      try {
        const call = createCall({
          serving,
          request,
          signal: controller.signal,
          notify,
          logLevel,
          scope: http._scope,
        });

        return await respond(handler.dispatcher, call, view);
      } finally {
        req.signal.removeEventListener('abort', abort);

        settled = true;

        const scope = own ?? (takenOver ? outer : undefined);

        if (scope) handler.globals.held.endWhenSettled(http, () => void scope.end());
        // No scope ended here (a middleware scope ends when the Response resolves, before a
        // streamed answer's work is held): close() still waits for work an abort left running.
        else if (!http._scope || mode !== 'json') handler.globals.held.track(http);
      }
    },
    {
      mode,
      keepAliveMs: handler.keepAliveMs,
      statusOf: (m: JsonObject) => statusOf(m, modern),
      onCancel: () =>
        controller.abort(new DOMException('The client closed the stream', 'AbortError')),
      report: (error) => handler.dispatcher.report(error, http),
    },
  );

  if (outer && !settled && res.headers.get('content-type')?.startsWith('text/event-stream')) {
    streamingScopes.set(outer, res);
    takenOver = true;
  }

  return res;
}
