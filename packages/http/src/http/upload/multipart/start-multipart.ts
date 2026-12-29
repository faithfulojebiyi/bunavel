import type { Context } from '../../context';
import { BodyConsumedError } from '../../exceptions/body-consumed.error';
import { UnsupportedMediaTypeException } from '../../exceptions/http-exceptions';
import { checkContentLength } from '../body-limit';
import { isMultipart } from '../extract-upload';
import { parseSize } from '../parse-size';
import type { FilesSpec } from '../upload.interface';
import type { MultipartOptions, MultipartPart } from './interfaces/multipart.interface';
import {
  DEFAULT_MAX_FIELDS,
  DEFAULT_MAX_FIELDS_SIZE,
  DEFAULT_MAX_HEADER_SIZE,
  DEFAULT_MAX_PARTS,
} from './multipart.constants';
import { readMultipart, type ResolvedMultipartOptions } from './read-multipart';

/** What `ctx.multipart()` takes from its route. */
export interface MultipartRoute {
  maxBodySize?: number | undefined;
  streamFiles?: FilesSpec | undefined;
}

/** Contexts whose body multipart() started reading. */
const streamed = new WeakSet<Context>();

/**
 * `ctx.multipart()`: the body's parts, checked against `options.files` (on a `streamFiles`
 * route, the route's `files`) and every limit while it streams in. A body read already (or
 * being read) throws BodyConsumedError.
 *
 *   for await (const part of ctx.multipart()) {
 *     if (part.kind === 'file') await part.saveTo(`./uploads/${randomFilename({ name: part.filename })}`);
 *   }
 */
export function multipartOf(
  ctx: Context,
  options: MultipartOptions | undefined,
): AsyncGenerator<MultipartPart, void, undefined> {
  if (ctx.req.bodyUsed || ctx.bodyCached || streamed.has(ctx)) throw new BodyConsumedError();

  // A mount's handler reads the body too: reading a clone would buffer all of it for that branch.
  if (ctx._cloneBody)
    throw new Error(
      `ctx.multipart() can't stream the body on a mount (${ctx.route.path}): the mounted handler reads it too, so it would be held in memory; read it with ctx.formData()`,
    );

  const parts = startMultipart(ctx.req, ctx.route, options, ctx.signal);

  streamed.add(ctx);

  return parts;
}

/**
 * Checks what can be checked before reading (415 for another type, 413 for a
 * declared Content-Length over the limit), then streams the parts of `req`.
 */
export function startMultipart(
  req: Request,
  route: MultipartRoute,
  options: MultipartOptions | undefined,
  signal: AbortSignal | undefined,
): AsyncGenerator<MultipartPart, void, undefined> {
  if (!isMultipart(req))
    throw new UnsupportedMediaTypeException('Expected a multipart/form-data body');

  const resolved = resolveOptions(route, options);

  if (resolved.maxBodySize !== undefined) checkContentLength(req, resolved.maxBodySize);

  return readMultipart(req.body, req.headers.get('content-type'), resolved, signal);
}

function resolveOptions(
  route: MultipartRoute,
  options: MultipartOptions | undefined,
): ResolvedMultipartOptions {
  const size = (value: MultipartOptions['maxBodySize'], name: string, fallback: number) =>
    value === undefined ? fallback : parseSize(value, `multipart(): ${name}`);

  return {
    files: options?.files ?? route.streamFiles,
    maxBodySize:
      options?.maxBodySize === undefined
        ? route.maxBodySize
        : parseSize(options.maxBodySize, 'multipart(): maxBodySize'),
    maxParts: count(options?.maxParts, 'maxParts', DEFAULT_MAX_PARTS),
    maxFields: count(options?.maxFields, 'maxFields', DEFAULT_MAX_FIELDS),
    maxFieldsSize: size(options?.maxFieldsSize, 'maxFieldsSize', DEFAULT_MAX_FIELDS_SIZE),
    maxHeaderSize: size(options?.maxHeaderSize, 'maxHeaderSize', DEFAULT_MAX_HEADER_SIZE),
  };
}

function count(value: number | undefined, name: string, fallback: number): number {
  if (value === undefined) return fallback;

  if (!Number.isInteger(value) || value < 0)
    throw new TypeError(`multipart(): ${name} must be a non-negative integer`);

  return value;
}
