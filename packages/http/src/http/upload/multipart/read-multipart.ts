import { PayloadTooLargeException } from '../../exceptions/http-exceptions';
import { ValidationException } from '../../exceptions/validation.exception';
import { malformedMultipart } from '../extract-upload';
import { fileIssues, missingIssue } from '../file-checks';
import type { FileRule, FilesSpec } from '../upload.interface';
import { headIssue } from '../check-content';
import { SIGNATURE_BYTES } from '../utils/file-signatures';
import { FilePart, type ReadAhead } from './file-part';
import type { MultipartPart } from './interfaces/multipart.interface';
import { MultipartParser } from './multipart-parser';
import { filePartType } from './utils/file-part-type';
import { partData } from './utils/part-data';
import { parseBoundary } from './utils/parse-boundary';

/** `MultipartOptions` with sizes in bytes and defaults applied. */
export interface ResolvedMultipartOptions {
  files: FilesSpec | undefined;
  maxBodySize: number | undefined;
  maxParts: number;
  maxFields: number;
  maxFieldsSize: number;
  maxHeaderSize: number;
}

const decoder = new TextDecoder();

/**
 * The parts of a multipart body, one at a time, checked against `options` as they arrive:
 * a file's type, extension and count when its headers are read (before it is yielded), its
 * size while it streams, and the required files and `minCount`s once the body ends. Errors are
 * thrown from `next()` (and a file's stream); either way the body's reader is cancelled.
 */
export async function* readMultipart(
  body: ReadableStream<Uint8Array> | null,
  contentType: string | null,
  options: ResolvedMultipartOptions,
  signal: AbortSignal | undefined,
): AsyncGenerator<MultipartPart, void, undefined> {
  const boundary = parseBoundary(contentType);

  if (body === null) throw malformedMultipart();

  signal?.throwIfAborted();

  const parser = new MultipartParser(body.getReader(), boundary, {
    maxBodySize: options.maxBodySize,
    maxHeaderSize: options.maxHeaderSize,
  });

  const onAbort = () => {
    try {
      parser.fail(signal!.reason);
    } catch {
      // fail() throws for its callers; the next read reports it.
    }
  };

  signal?.addEventListener('abort', onAbort, { once: true });

  const { files: spec } = options;
  const counts = new Map<string, number>();
  let parts = 0;
  let fields = 0;
  let fieldBytes = 0;

  try {
    for (;;) {
      const event = await parser.next();

      if (event.type === 'done') break;

      if (event.type !== 'part') throw malformedMultipart();

      if (++parts > options.maxParts) throw tooMany('parts', options.maxParts);

      const { disposition, name, filename, contentType: partType } = event.headers;

      // Not a form field (as Bun's formData() drops it): skipped.
      if (disposition !== 'form-data' || name === undefined) {
        await skipPart(parser);
        continue;
      }

      const rule: FileRule | undefined = spec && Object.hasOwn(spec, name) ? spec[name] : undefined;

      if (filename === undefined) {
        if (rule) throw invalid(name, 'Expected a file');

        if (++fields > options.maxFields) throw tooMany('text fields', options.maxFields);

        const chunks: Uint8Array[] = [];

        for (;;) {
          const next = await partData(parser);

          if (next.type === 'end') break;

          fieldBytes += next.bytes.byteLength;

          if (fieldBytes > options.maxFieldsSize) {
            throw new PayloadTooLargeException({
              message: `Text fields are larger than ${options.maxFieldsSize} bytes`,
              maxFieldsSize: options.maxFieldsSize,
            });
          }

          chunks.push(next.bytes);
        }

        yield { kind: 'field', name, value: decoder.decode(Buffer.concat(chunks)) };
        continue;
      }

      // A browser sends an empty file input as a nameless, empty part: no file.
      const ahead = filename === '' ? await readAhead(parser, 1) : undefined;

      if (ahead?.ended && ahead.chunks.length === 0) continue;

      const type = filePartType(partType, filename);

      if (spec) checkFile(rule, name, { name: filename, type }, counts);

      const read =
        rule?.content && rule.types ? await readAhead(parser, SIGNATURE_BYTES, ahead) : ahead;

      if (read && rule?.content && rule.types) {
        const head = Buffer.concat(read.chunks).subarray(0, SIGNATURE_BYTES);
        const issue = headIssue(name, head, { name: filename, type }, rule.types);

        if (issue) throw new ValidationException([issue]);
      }

      const part = new FilePart(name, filename, type, parser, rule?.maxSize, read);

      yield part;
      await part.settle();
    }

    if (spec) {
      const issues = Object.keys(spec).flatMap((field) => {
        const issue = missingIssue(field, spec[field]!, counts.get(field) ?? 0);

        return issue ? [issue] : [];
      });

      if (issues.length > 0) throw new ValidationException(issues);
    }
  } finally {
    signal?.removeEventListener('abort', onAbort);
    parser.release();
  }
}

/** The checks a file's headers allow: declared field, count, type and extension. */
function checkFile(
  rule: FileRule | undefined,
  name: string,
  file: { name: string; type: string },
  counts: Map<string, number>,
): void {
  if (!rule) throw invalid(name, 'Unexpected file');

  const count = (counts.get(name) ?? 0) + 1;

  counts.set(name, count);

  // Several files where one is expected: a client mistake, not an oversized request.
  if (!rule.many && count > 1) throw invalid(name, 'Only one file is accepted');

  if (rule.maxCount !== undefined && count > rule.maxCount) {
    throw new PayloadTooLargeException({
      message: `At most ${rule.maxCount} files are accepted in '${name}'`,
      field: name,
      maxCount: rule.maxCount,
    });
  }

  const issues = fileIssues(name, rule, file);

  if (issues.length > 0) throw new ValidationException(issues);
}

/**
 * Reads a part's data until `bytes` are held or the part ends, continuing `from`: the chunks
 * are handed to its FilePart, which streams them first.
 */
async function readAhead(
  parser: MultipartParser,
  bytes: number,
  from: ReadAhead = { chunks: [], ended: false },
): Promise<ReadAhead> {
  let held = from.chunks.reduce((n, c) => n + c.byteLength, 0);

  while (!from.ended && held < bytes) {
    const event = await partData(parser);

    if (event.type === 'end') from.ended = true;
    else {
      from.chunks.push(event.bytes);
      held += event.bytes.byteLength;
    }
  }

  return from;
}

async function skipPart(parser: MultipartParser): Promise<void> {
  for (;;) if ((await partData(parser)).type === 'end') return;
}

const invalid = (path: string, message: string) =>
  new ValidationException([{ in: 'files', path, message }]);

const tooMany = (what: string, max: number) =>
  new PayloadTooLargeException({
    message: `A multipart body may have at most ${max} ${what}`,
    max,
  });
