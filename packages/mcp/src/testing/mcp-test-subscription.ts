import type { JsonObject } from '../interfaces/protocol.interface';
import { readMessages } from './read-messages';

/** One open `subscriptions/listen` stream. */
export class McpTestSubscription {
  private readonly queue: JsonObject[] = [];
  private waiting: ((message: JsonObject | undefined) => void) | undefined;
  private ended = false;

  constructor(
    readonly response: Response,
    private readonly controller: AbortController,
  ) {
    void this.pump();
  }

  private async pump(): Promise<void> {
    try {
      const sse = this.response.headers.get('content-type')?.startsWith('text/event-stream');

      // A JSON answer (an error, or the final result at shutdown) is the whole stream.
      if (sse) for await (const message of readMessages.stream(this.response)) this.push(message);
      else for (const message of await readMessages(this.response)) this.push(message);
    } catch {
      // Closed.
    }

    this.ended = true;
    this.waiting?.(undefined);
  }

  private push(message: JsonObject): void {
    if (this.waiting) {
      const resolve = this.waiting;

      this.waiting = undefined;
      resolve(message);
    } else this.queue.push(message);
  }

  /** The next message (a notification, or the final result), or undefined once the stream ended. */
  next(timeoutMs = 2000): Promise<JsonObject | undefined> {
    const queued = this.queue.shift();

    if (queued) return Promise.resolve(queued);

    if (this.ended) return Promise.resolve(undefined);

    return new Promise((resolve, reject) => {
      const waiting = (message: JsonObject | undefined) => {
        clearTimeout(timer);
        resolve(message);
      };

      // Timed out: stop waiting, so the next message is queued for the next call.
      const timer = setTimeout(() => {
        if (this.waiting === waiting) this.waiting = undefined;

        reject(new Error(`no MCP notification within ${timeoutMs}ms`));
      }, timeoutMs);

      this.waiting = waiting;
    });
  }

  close(): void {
    this.controller.abort();
    void this.response.body?.cancel().catch(() => {});
  }
}
