import type { JsonObject, JsonRpcNotification } from '../interfaces/protocol.interface';
import { jsonText } from '../protocol/json-text';
import { SseWriter } from './sse-writer';

export type ResponseMode = 'auto' | 'json' | 'sse';

export interface ExchangeOptions {
  mode: ResponseMode;
  keepAliveMs: number;
  /** The status of the final message when it is sent as a JSON body. */
  statusOf: (message: JsonObject) => number;
  /** Runs when the client goes away before the response is complete. */
  onCancel: () => void;
  /** Where a message that can't be serialized is reported. */
  report: (error: unknown) => void;
}

/**
 * Serves one request over HTTP: `run` produces its response message and may notify before
 * it. `json` answers with the message alone (notifications dropped); `sse` streams from the
 * start; `auto` answers with JSON unless a notification comes first, then streams.
 * Notifications sent once the response is complete are dropped.
 */
export function exchange(
  run: (notify: (message: JsonRpcNotification) => void) => Promise<JsonObject>,
  options: ExchangeOptions,
): Promise<Response> {
  const { mode, keepAliveMs, report } = options;
  const jsonResponse = (message: JsonObject) =>
    new Response(jsonText(message, report), {
      status: options.statusOf(message),
      headers: { 'Content-Type': 'application/json' },
    });

  if (mode === 'json') return run(() => {}).then(jsonResponse);

  return new Promise<Response>((resolve, reject) => {
    let sse: SseWriter | undefined;
    let done = false;

    const open = () => {
      if (!sse) {
        sse = new SseWriter(keepAliveMs, options.onCancel);
        resolve(sse.response);
      }

      return sse;
    };

    const notify = (message: JsonRpcNotification) => {
      if (done) return;

      const text = jsonText(message, report);

      if (text !== undefined) open().writeText(text);
    };

    if (mode === 'sse') open();

    run(notify).then(
      (message) => {
        done = true;

        if (sse) {
          sse.writeText(jsonText(message, report)!);
          sse.close();
        } else resolve(jsonResponse(message));
      },
      (error: unknown) => {
        done = true;

        if (sse) sse.close();
        else reject(error);
      },
    );
  });
}
