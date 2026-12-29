import { BadRequestException, PayloadTooLargeException } from '../../exceptions/http-exceptions';
import { malformedMultipart } from '../extract-upload';
import type { ParserEvent } from './interfaces/part-headers.interface';
import { CR, HEADER_END, LF } from './multipart.constants';
import { locateDelimiter } from './utils/locate-delimiter';
import { parsePartHeaders } from './utils/parse-part-headers';

const enum State {
  Preamble,
  Headers,
  Body,
  Done,
}

const EMPTY = Buffer.alloc(0);

/** The body's reader: what the parser uses of a `ReadableStreamDefaultReader`. */
export interface BodyReader {
  read(): Promise<
    { done: true; value?: Uint8Array | undefined } | { done: false; value: Uint8Array }
  >;
  cancel(reason?: unknown): Promise<void>;
}

export interface ParserLimits {
  /** Most bytes read from the body; undefined for no limit. */
  maxBodySize: number | undefined;
  /** Most bytes in one part's header block. */
  maxHeaderSize: number;
}

/**
 * An incremental multipart parser (RFC 2046, RFC 7578), pulled by its reader: `next()` reads
 * from the body only when the bytes it holds can't produce the next event. Part bodies come out
 * as views of the chunks read. Between chunks, part content holds back only a possible start of
 * a delimiter (from a CR in its last bytes), so a chunk is usually used as it is; when bytes are
 * held, they and the next chunk are joined into one copy. Each byte is searched about once
 * (Buffer.indexOf), whatever the chunking.
 *
 * A delimiter is CRLF, `--` and the boundary, followed by `--` (the close delimiter) or by
 * optional spaces or tabs and CRLF. The same bytes followed by anything else are part content,
 * as in Bun's `formData()`. The body starts as if a CRLF came first, so a body that begins with
 * the boundary has no preamble; the preamble and epilogue are ignored.
 */
export class MultipartParser {
  private buf: Buffer = Buffer.from('\r\n');
  private state = State.Preamble;
  private readonly delimiter: Buffer;
  private readonly queued: ParserEvent[] = [];
  private eof = false;
  private bytesRead = 0;
  private failure: { error: unknown } | undefined;

  constructor(
    private readonly reader: BodyReader,
    boundary: string,
    private readonly limits: ParserLimits,
  ) {
    this.delimiter = Buffer.from(`\r\n--${boundary}`);
  }

  /** Whether the close delimiter was reached. */
  get done(): boolean {
    return this.state === State.Done;
  }

  /** The next event, reading as much of the body as it takes. Never call it concurrently. */
  async next(): Promise<ParserEvent> {
    for (;;) {
      if (this.failure) throw this.failure.error;

      const event = this.queued.shift() ?? this.step();

      if (event) return event;

      // The body ended before the close delimiter.
      if (this.eof) this.fail(malformedMultipart());
      else await this.fill();
    }
  }

  /** Stops reading: the body's reader is cancelled, and `next()` throws `error` from now on. */
  fail(error: unknown): never {
    if (!this.failure) {
      this.failure = { error };
      this.reader.cancel(error).catch(() => {});
    }

    throw this.failure.error;
  }

  /** Lets go of the body: cancels the reader unless the whole body was read. */
  release(): void {
    if (!this.eof && !this.failure) this.reader.cancel().catch(() => {});

    this.failure ??= { error: new Error('The multipart body was released') };
  }

  private async fill(): Promise<void> {
    let result: Awaited<ReturnType<BodyReader['read']>>;

    try {
      result = await this.reader.read();
    } catch (error) {
      // A body cut off mid-stream is the client's fault: a 400.
      this.fail(
        this.failure
          ? this.failure.error
          : new BadRequestException('Malformed multipart body', { cause: error }),
      );
    }

    // Failed (aborted, over a limit) while the read was pending.
    if (this.failure) throw this.failure.error;

    if (result.done) {
      this.eof = true;

      return;
    }

    const chunk = result.value;
    const limit = this.limits.maxBodySize;

    this.bytesRead += chunk.byteLength;

    if (limit !== undefined && this.bytesRead > limit) {
      this.fail(
        new PayloadTooLargeException({
          message: `Request body is larger than ${limit} bytes`,
          limit,
        }),
      );
    }

    // Nothing held (the usual case in part content): the chunk is used as it is. Otherwise the
    // held bytes (under a delimiter's length, or a header block) and the chunk are copied into one.
    this.buf =
      this.buf.length === 0
        ? Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength)
        : Buffer.concat([this.buf, chunk]);
  }

  /** The next event the held bytes give, or undefined when more are needed. */
  private step(): ParserEvent | undefined {
    for (;;) {
      switch (this.state) {
        case State.Preamble: {
          const found = locateDelimiter(this.buf, this.delimiter);

          if (found.kind === 'none') {
            this.keepTail(this.buf.length - (this.delimiter.length - 1));

            return undefined;
          }

          if (found.kind === 'partial') {
            this.buf = this.buf.subarray(found.at);

            return undefined;
          }

          if (found.close) return this.finish();

          this.buf = this.buf.subarray(found.after);
          this.state = State.Headers;
          continue;
        }

        case State.Headers:
          return this.headers();

        case State.Body:
          return this.body();

        case State.Done:
          return { type: 'done' };
      }
    }
  }

  private headers(): ParserEvent | undefined {
    const buf = this.buf;
    const max = this.limits.maxHeaderSize;

    if (buf.length < 2) return undefined;

    // A part without headers: the blank line comes first.
    const end = buf[0] === CR && buf[1] === LF ? -2 : buf.indexOf(HEADER_END);

    if (end === -1) {
      if (buf.length > max) this.fail(headersTooLarge(max));

      return undefined;
    }

    if (end > max) this.fail(headersTooLarge(max));

    const block = end === -2 ? EMPTY : buf.subarray(0, end);

    this.buf = buf.subarray(end + 4);
    this.state = State.Body;

    try {
      return { type: 'part', headers: parsePartHeaders(block) };
    } catch (error) {
      this.fail(error);
    }
  }

  private body(): ParserEvent | undefined {
    const buf = this.buf;
    const found = locateDelimiter(this.buf, this.delimiter);

    if (found.kind === 'found') {
      if (found.at > 0) this.queued.push({ type: 'data', bytes: view(buf, 0, found.at) });

      this.queued.push({ type: 'end' });

      if (found.close) this.queued.push(this.finish());
      else {
        this.buf = buf.subarray(found.after);
        this.state = State.Headers;
      }

      return this.queued.shift();
    }

    if (found.kind === 'partial') {
      this.buf = buf.subarray(found.at);

      return found.at > 0 ? { type: 'data', bytes: view(buf, 0, found.at) } : undefined;
    }

    // Everything but a possible start of a delimiter (a CR in the last bytes) is content.
    const cr = buf.indexOf(CR, Math.max(0, buf.length - (this.delimiter.length - 1)));
    const cut = cr === -1 ? buf.length : cr;

    if (cut === 0) return undefined;

    this.buf = buf.subarray(cut);

    return { type: 'data', bytes: view(buf, 0, cut) };
  }

  private finish(): ParserEvent {
    this.state = State.Done;
    this.buf = EMPTY;

    return { type: 'done' };
  }

  /** Keeps the bytes from `from` on (a possible delimiter start), at most the delimiter's length. */
  private keepTail(from: number): void {
    if (from > 0) this.buf = this.buf.subarray(from);
  }
}

const view = (buf: Buffer, start: number, end: number): Uint8Array =>
  new Uint8Array(buf.buffer, buf.byteOffset + start, end - start);

const headersTooLarge = (max: number) =>
  new PayloadTooLargeException({
    message: `A multipart part's headers are larger than ${max} bytes`,
    maxHeaderSize: max,
  });
