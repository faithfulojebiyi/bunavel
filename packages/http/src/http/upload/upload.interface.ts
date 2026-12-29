/** The `FormData` Bun's `Request.formData()` resolves to (iterable, entries are `string | File`). */
export type RequestFormData = Awaited<ReturnType<Request['formData']>>;

/** Bytes, or a string with a unit: `'512kb'`, `'2mb'`, `'1.5gb'` (binary multiples: 1kb = 1024 bytes). */
export type Size = number | `${number}${'b' | 'kb' | 'mb' | 'gb'}`;

export interface FileOptions {
  /** Largest accepted file. A bigger one answers 413. */
  maxSize?: Size;
  /**
   * Accepted MIME types, exact (`'image/png'`) or by family (`'image/*'`; the full wildcard
   * accepts any file, including one with no type). Parameters such as `;charset=utf-8` are
   * ignored. Two types must match:
   * - `File.type`. Bun takes it from the part's `Content-Type`; from the file name's extension
   *   when the client sends none or `application/octet-stream`, and always for active-content
   *   extensions (`.html`, `.htm`, `.shtml`, `.xhtml`, `.xht`, `.svg`, `.svgz`, `.xml`, `.xsl`,
   *   `.xslt`, `.js`, `.mjs`, `.cjs`).
   * - The type of the name's extension, when Bun knows it: `x.pdf` sent as `image/png` is refused
   *   by `image/*`. A name without an extension, or with one Bun doesn't know, checks only the
   *   first: `x.phtml` sent as `image/png` passes `image/*`, so list `extensions` too.
   *
   * Neither proves what the bytes are; `content: true` checks them too. Anything else answers 400.
   */
  types?: readonly string[];
  /**
   * Default false. When true, each file's first 64 bytes (only those are read) must be the
   * signature of a type `types` accepts: a JPEG named `x.png` and sent as `image/png` is refused by
   * `['image/png']`, as are bytes that match no known signature. The file must have been sent as
   * that format: `File.type`, and the name's type when Bun knows the extension, must each be a type
   * the bytes identify (aliases count; no type or `application/octet-stream` claims nothing). So a
   * GIF sent as `image/png`, or as `x.html`, is refused even by the full wildcard. Checked
   * after every other rule, only for files that passed them; a mismatch answers 400.
   *
   * Needs `types`, and each listed type must be one a signature identifies: PNG, JPEG, GIF, WebP,
   * AVIF, HEIC/HEIF, BMP, TIFF, ICO, PDF, ZIP, GZIP, MP3, MP4/M4A/M4V, MOV, 3GP, WebM, Matroska,
   * Ogg, WAV, FLAC, WOFF, WOFF2. Other types (text formats such as `text/*`, `application/json`,
   * `image/svg+xml`, or binary ones bunavel has no signature for) throw when declared. MP3 without
   * an ID3 tag is recognized by a four-byte frame header: a weak signal. ZIP-based formats (`.docx`,
   * `.xlsx`, `.pptx`, `.odt`, `.epub`, `.jar`) pass when the bytes are a ZIP: that proves a ZIP
   * container, not a valid document. The bytes prove the format's header, not that the rest of the file is well formed.
   */
  content?: boolean;
  /** Accepted file name extensions, with or without the dot, case-insensitive (`['.png', 'jpg']`). */
  extensions?: readonly string[];
}

export interface SingleFileOptions extends FileOptions {
  /** Default false: a missing file answers 400. When true, `ctx.files.x` is `File | undefined`. */
  optional?: boolean;
}

export interface MultipleFilesOptions extends FileOptions {
  /** Most files accepted under the field. More answer 413. */
  maxCount?: number;
  /** Default 0. Fewer files answer 400. */
  minCount?: number;
}

declare const kind: unique symbol;

/** A rule for one multipart field, from `UploadedFile()` or `UploadedFiles()`. */
export interface FileRule<
  K extends 'one' | 'many' = 'one' | 'many',
  Required extends boolean = boolean,
> {
  readonly [kind]?: { k: K; r: Required };
  readonly many: K extends 'many' ? true : false;
  readonly optional: boolean;
  readonly maxSize: number | undefined;
  readonly minCount: number;
  readonly maxCount: number | undefined;
  readonly types: readonly string[] | undefined;
  readonly extensions: readonly string[] | undefined;
  readonly content: boolean;
}

/** Route option `files`: the multipart fields that carry files, by field name. */
export type FilesSpec = Record<string, FileRule>;

/** `ctx.files`, typed from the route's `files` option. */
export type UploadedFilesOf<S> = S extends FilesSpec
  ? {
      readonly [K in keyof S]: S[K] extends FileRule<'many', boolean>
        ? File[]
        : S[K] extends FileRule<'one', true>
          ? File
          : File | undefined;
    }
  : undefined;

/** Required unless `optional` may be true: a non-literal boolean gives `File | undefined`. */
export type RequiredOf<O> = O extends { optional: infer X }
  ? [X] extends [false | undefined]
    ? true
    : false
  : true;
