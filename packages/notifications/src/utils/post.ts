import type { PostOptions } from '../interfaces/post-options.interface';
import { USER_AGENT } from '../notifications.constants';
import { httpFailure } from './http-failure';
import { networkFailure } from './network-failure';
import { readBody } from './read-body';

/**
 * POSTs to a provider's own API (a fixed, trusted URL) with fetch and reads the first 4096 bytes
 * of the answer. A request with no answer fails through networkFailure(), a non-2xx answer
 * through httpFailure(). Redirects aren't followed: a 3xx fails, so a POST never lands
 * somewhere else. URLs from messages or notifiables go through SafeHttp.post() instead.
 */
export async function post(
  channel: string,
  url: string,
  options: PostOptions,
): Promise<{ status: number; body: unknown }> {
  let res: Response;

  try {
    res = await fetch(url, {
      method: 'POST',
      body: options.body,
      headers: { 'user-agent': USER_AGENT, ...options.headers },
      signal: options.signal,
      redirect: 'manual',
    });
  } catch (error) {
    throw networkFailure(channel, error);
  }

  const body = await readBody(res);

  if (!res.ok)
    throw httpFailure(channel, res.status, res.statusText, body, options.describe?.(body));

  return { status: res.status, body };
}
