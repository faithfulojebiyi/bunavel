import type { Context } from '@bunavel/http';

const encoder = new TextEncoder();

/** Frames a subscriber may leave unread, checked once a second, three checks running. */
const MAX_BACKLOG = 1024;
const BACKLOG_CHECK_MS = 1000;
const BACKLOG_STRIKES = 3;

export const SSE_HEADERS = {
  'Content-Type': 'text/event-stream',
  'Cache-Control': 'no-cache, no-transform',
  Connection: 'keep-alive',
  // Proxies (nginx) buffer otherwise, holding progress back until the end.
  'X-Accel-Buffering': 'no',
};

/**
 * One SSE response: JSON-RPC messages as `message` events, keep-alive comments while it is
 * open. `onCancel` runs when the client goes away before the server closes it.
 */
export class SseWriter {
  readonly response: Response;
  private controller!: ReadableStreamDefaultController<Uint8Array>;
  private closed = false;
  private timer: ReturnType<typeof setInterval> | undefined;
  private watch: ReturnType<typeof setInterval> | undefined;

  constructor(
    keepAliveMs: number,
    private readonly onCancel: () => void,
    status = 200,
  ) {
    const stream = new ReadableStream<Uint8Array>({
      start: (controller) => {
        this.controller = controller;
      },
      cancel: () => {
        if (this.closed) return;

        this.stop();
        this.onCancel();
      },
    });

    this.response = new Response(stream, { status, headers: SSE_HEADERS });

    if (keepAliveMs > 0) {
      this.timer = setInterval(() => this.frame(': keepalive\n\n'), keepAliveMs);
      this.timer.unref?.();
    }
  }

  /**
   * Drops a long-lived stream whose client stopped reading, which would otherwise have every
   * later message buffered: when the backlog stays past MAX_BACKLOG frames across several
   * checks. A burst a reading client drains between checks never trips it.
   */
  dropWhenBacklogged(): void {
    let strikes = 0;

    this.watch = setInterval(() => {
      strikes = (this.controller.desiredSize ?? 0) < -MAX_BACKLOG ? strikes + 1 : 0;

      if (strikes < BACKLOG_STRIKES) return;

      // Errored rather than closed, so the frames queued for it are freed at once.
      this.stop();

      try {
        this.controller.error(new Error('MCP subscriber stopped reading'));
      } catch {
        // Already closed.
      }

      this.onCancel();
    }, BACKLOG_CHECK_MS);
    this.watch.unref?.();
  }

  get isClosed(): boolean {
    return this.closed;
  }

  write(message: unknown): void {
    this.writeText(JSON.stringify(message));
  }

  /** A message already serialized as JSON. */
  writeText(json: string): void {
    this.frame(`event: message\ndata: ${json}\n\n`);
  }

  close(): void {
    if (this.closed) return;

    this.stop();

    try {
      this.controller.close();
    } catch {
      // Already errored: the client left.
    }
  }

  private stop(): void {
    this.closed = true;
    clearInterval(this.timer);
    clearInterval(this.watch);
  }

  private frame(text: string): void {
    if (this.closed) return;

    try {
      this.controller.enqueue(encoder.encode(text));
    } catch {
      this.stop();
    }
  }
}

/** Long-lived SSE responses outlast Bun's idle timeout: keep-alives are their heartbeat. */
export function noIdleTimeout(http: Context): void {
  try {
    http.server.timeout(http.req, 0);
  } catch {
    // A stand-in server (app.handle()) has no sockets to time out.
  }
}
