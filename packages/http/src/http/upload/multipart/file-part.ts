import { PayloadTooLargeException } from '../../exceptions/http-exceptions';
import type { MultipartFile, PartStore } from './interfaces/multipart.interface';
import type { MultipartParser } from './multipart-parser';
import { type PartEvent, partData } from './utils/part-data';

/** A part's data read before it is handed out; `ended` when the part ended there. */
export interface ReadAhead {
  chunks: Uint8Array[];
  ended: boolean;
}

/** Errors a file stream that was being read when the iterator moved on to the next part. */
export class PartSkippedError extends Error {
  constructor(field: string) {
    super(`The upload moved on to the next part before the file in '${field}' was read`);
    this.name = 'PartSkippedError';
  }
}

/**
 * A streamed file part. Its stream pulls straight from the parser (high water mark 0: nothing is
 * read before the consumer asks), so the request body is read as fast as the file is consumed.
 *
 * The parser has one reader at a time: the stream's pulls until the iterator asks for the next
 * part, then `settle()`. Once settling starts, a pull no longer touches the parser (it errors
 * the stream instead), so a consumer with reads still pending can't race the drain.
 */
export class FilePart implements MultipartFile {
  readonly kind = 'file';
  readonly stream: ReadableStream<Uint8Array>;
  private bytes = 0;
  private ended = false;
  private cancelled = false;
  private failure: { error: unknown } | undefined;
  private pulling: Promise<void> | undefined;
  private settling: Promise<void> | undefined;
  private controller!: ReadableStreamDefaultController<Uint8Array>;

  constructor(
    readonly name: string,
    readonly filename: string,
    readonly type: string,
    private readonly parser: MultipartParser,
    private readonly maxSize: number | undefined,
    /** Bytes read ahead (to tell an empty file input from a file, or check its signature). */
    private ahead: ReadAhead | undefined,
  ) {
    this.stream = new ReadableStream<Uint8Array>(
      {
        start: (controller) => {
          this.controller = controller;
        },
        pull: (controller) => (this.pulling = this.pump(controller)),
        cancel: () => {
          this.cancelled = true;
        },
      },
      { highWaterMark: 0 },
    );
  }

  get size(): number {
    return this.bytes;
  }

  async saveTo(path: string): Promise<number> {
    // Throws for a stream read already, before anything at `path` is touched.
    const reader = this.stream.getReader();
    let sink: Bun.FileSink | undefined;

    try {
      for (;;) {
        const { done, value } = await reader.read();

        if (done) break;

        // Opened on the first chunk: a stream that fails before any byte leaves `path` alone.
        sink ??= Bun.file(path).writer();
        sink.write(value);
        // Flushed per chunk, so a slow disk holds the upload back instead of buffering it.
        await sink.flush();
      }

      // An empty file is still written.
      sink ??= Bun.file(path).writer();
      await sink.end();

      return this.bytes;
    } catch (error) {
      if (sink) {
        try {
          await sink.end();
        } catch {
          // The write itself may be what failed.
        }

        // Only a file this call wrote is removed.
        await Bun.file(path)
          .delete()
          .catch(() => {});
      }

      throw error;
    } finally {
      reader.releaseLock();
    }
  }

  store(target: PartStore, key: string, options?: { type?: string }): Promise<number> {
    const type = options?.type ?? (this.type || undefined);

    return target.write(key, new Response(this.stream), type === undefined ? {} : { type });
  }

  async skip(): Promise<void> {
    if (!this.stream.locked) await this.stream.cancel();

    return this.settle();
  }

  /**
   * Called before the next part: waits for reads in progress, rethrows the stream's error, and
   * discards what the consumer didn't read (still counted against `maxSize`). The stream is
   * errored, so a late read can't mistake what is left of it for a whole file.
   */
  settle(): Promise<void> {
    return (this.settling ??= this.drain());
  }

  private async drain(): Promise<void> {
    // Pulls from now on leave the parser alone; wait for the one in flight, if any.
    for (let pulling = this.pulling; ; pulling = this.pulling) {
      await pulling;

      if (pulling === this.pulling) break;
    }

    if (this.failure) throw this.failure.error;

    if (this.ended) return;

    this.errorStream(new PartSkippedError(this.name));

    for (;;) {
      const event = this.fromAhead() ?? (await partData(this.parser));

      if (event.type === 'end') break;

      this.count(event.bytes);
    }

    this.ended = true;
  }

  /** The next event read ahead: its chunks, then its end when it ended there. */
  private fromAhead(): PartEvent | undefined {
    const ahead = this.ahead;

    if (!ahead) return undefined;

    const bytes = ahead.chunks.shift();

    if (bytes) return { type: 'data', bytes };

    this.ahead = undefined;

    return ahead.ended ? { type: 'end' } : undefined;
  }

  private async pump(controller: ReadableStreamDefaultController<Uint8Array>): Promise<void> {
    if (this.settling) {
      this.errorStream(new PartSkippedError(this.name));

      return;
    }

    try {
      const event = this.fromAhead() ?? (await partData(this.parser));

      if (event.type === 'end') {
        this.ended = true;
        controller.close();

        return;
      }

      this.count(event.bytes);
      controller.enqueue(event.bytes);
    } catch (error) {
      this.failure ??= { error };
      this.errorStream(error);
    }
  }

  /** Counts a chunk against `maxSize`: past it, the body stops being read and this throws 413. */
  private count(bytes: Uint8Array): void {
    this.bytes += bytes.byteLength;

    if (this.maxSize !== undefined && this.bytes > this.maxSize) {
      this.parser.fail(
        new PayloadTooLargeException({
          message: `File in '${this.name}' is larger than ${this.maxSize} bytes`,
          field: this.name,
          maxSize: this.maxSize,
        }),
      );
    }
  }

  private errorStream(error: unknown): void {
    if (this.cancelled) return;

    try {
      this.controller.error(error);
    } catch {
      // Already closed or errored.
    }
  }
}
