import type { FilesSpec, Size } from '../../upload.interface';

/** Options of `ctx.multipart()`. Every limit is checked while the body streams in. */
export interface MultipartOptions {
  /**
   * The file fields and their rules (`UploadedFile()`, `UploadedFiles()`). Defaults to the
   * route's `files` on a `streamFiles` route. With rules, a file under any other field answers
   * 400; without, any field may carry files.
   */
  files?: FilesSpec;
  /** Largest body, in bytes or `'10mb'` (413 past it). Defaults to the route's body limit. */
  maxBodySize?: Size;
  /** Most parts of any kind (413 past it). Default 1000. */
  maxParts?: number;
  /** Most text fields (413 past it). Default 1000. */
  maxFields?: number;
  /** Most bytes of all text fields together, which are held in memory (413 past it). Default 1 MiB. */
  maxFieldsSize?: Size;
  /** Most bytes in one part's header block (413 past it). Default 16 KiB. */
  maxHeaderSize?: Size;
}

/** A text field of a streamed multipart body. */
export interface MultipartField {
  readonly kind: 'field';
  readonly name: string;
  /** The value, decoded as UTF-8. */
  readonly value: string;
}

/**
 * Where `part.store()` writes: a `bunavel/storage` disk or the `Storage` service, or anything
 * whose `write()` takes a `Response` and streams its body.
 */
export interface PartStore {
  write(key: string, data: Response, options?: { type?: string }): Promise<number>;
}

/**
 * A file of a streamed multipart body. Read `stream` (or call `saveTo()`, `store()` or `skip()`)
 * before asking for the next part: the next part comes after this one's bytes, so an unread
 * stream is skipped, and one read halfway errors.
 */
export interface MultipartFile {
  readonly kind: 'file';
  /** The field name. */
  readonly name: string;
  /** The client's file name, as sent: never use it as a path (see `randomFilename()`). */
  readonly filename: string;
  /** The type Bun's `formData()` would give the `File`: from Content-Type, or the name's extension. */
  readonly type: string;
  /**
   * The file's bytes as they arrive. It errors with a 413 once the rule's `maxSize` is passed,
   * and with the request's error when the body is cut off or the request is aborted.
   */
  readonly stream: ReadableStream<Uint8Array>;
  /** Bytes read so far (the file's size once its stream is done). */
  readonly size: number;
  /**
   * Streams the file to `path` with a `FileSink`; resolves to the bytes written. A failed
   * upload (too large, cut off, aborted) removes the partly written file and rejects.
   */
  saveTo(path: string): Promise<number>;
  /** Streams the file to a storage disk: `disk.write(key, new Response(stream), { type })`. */
  store(target: PartStore, key: string, options?: { type?: string }): Promise<number>;
  /** Discards the file's bytes. */
  skip(): Promise<void>;
}

/** One part of a streamed multipart body, in the order the client sent them. */
export type MultipartPart = MultipartField | MultipartFile;
