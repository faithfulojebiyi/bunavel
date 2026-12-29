import { ErrorCode } from '../protocol/error-codes';
import { jsonError } from './json-error';

/** The request's body parsed as JSON, read up to `max` bytes. */
export async function readJsonBody(
  req: Request,
  max: number,
): Promise<
  { ok: true; body: unknown } | { ok: false; reason: 'too-large' | 'unreadable' | 'invalid' }
> {
  const length = Number(req.headers.get('content-length') ?? Number.NaN);

  if (length > max) return { ok: false, reason: 'too-large' };

  let bytes: Uint8Array;

  try {
    if (!req.body) bytes = new Uint8Array();
    else {
      const chunks: Uint8Array[] = [];
      let size = 0;

      for await (const chunk of req.body) {
        size += chunk.byteLength;

        if (size > max) {
          await req.body.cancel().catch(() => {});

          return { ok: false, reason: 'too-large' };
        }

        chunks.push(chunk);
      }

      bytes = Buffer.concat(chunks);
    }
  } catch {
    return { ok: false, reason: 'unreadable' };
  }

  try {
    return { ok: true, body: JSON.parse(new TextDecoder().decode(bytes)) };
  } catch {
    return { ok: false, reason: 'invalid' };
  }
}

/** Whether a Content-Type names JSON (`application/json`, with or without parameters). */
export function isJsonContentType(value: string | null): boolean {
  return value?.split(';', 1)[0]?.trim().toLowerCase() === 'application/json';
}

/** Whether an Accept header takes `type` (or a wildcard covering it). */
export function accepts(header: string | null, type: string): boolean {
  if (!header) return false;

  const [major] = type.split('/');

  return header.split(',').some((part) => {
    const media = part.split(';', 1)[0]!.trim().toLowerCase();

    return media === type || media === '*/*' || media === `${major}/*`;
  });
}

/** The request's JSON body, or the HTTP error answering a body too large, unreadable or invalid. */
export async function readBodyOrError(
  req: Request,
  max: number,
): Promise<{ body: unknown } | Response> {
  const read = await readJsonBody(req, max);

  if (read.ok) return { body: read.body };

  if (read.reason === 'too-large')
    return jsonError(
      413,
      ErrorCode.ConnectionClosed,
      `Payload Too Large: the request body exceeds ${max} bytes`,
    );

  return read.reason === 'unreadable'
    ? jsonError(400, ErrorCode.ParseError, 'Parse error: the request body could not be read')
    : jsonError(400, ErrorCode.ParseError, 'Parse error: Invalid JSON');
}
