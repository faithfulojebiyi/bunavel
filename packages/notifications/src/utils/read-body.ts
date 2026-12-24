import { readBounded } from '@bunavel/webhooks/security';
import { MAX_RESPONSE_BYTES } from '../notifications.constants';
import { parseBody } from './parse-body';

/**
 * A response's body: its first 4096 bytes, parsed when it is JSON, else as text. Reading stops
 * there; the rest is never downloaded.
 */
export async function readBody(res: Response): Promise<unknown> {
  return parseBody(await readBounded(res, MAX_RESPONSE_BYTES), res.headers.get('content-type'));
}
