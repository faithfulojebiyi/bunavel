import { timingSafeEqual } from 'node:crypto';

/** What signed request state binds the value to, so it can't be replayed elsewhere. */
export interface StateBinding {
  /** The method and primitive the state was issued for, e.g. `tools/call book_flight`. */
  target: string;
  /** Who it was issued to: the token's subject or client, when there is one. */
  principal: string | undefined;
}

interface Payload {
  v: unknown;
  t: string;
  p?: string;
  e: number;
}

/**
 * HMAC-SHA256-signed `requestState` for multi round-trip requests: the value, the request it
 * belongs to, the principal and an expiry, as the spec asks servers to bind state to.
 * Format: `base64url(payload).base64url(mac)`.
 */
export class RequestStateSigner {
  private readonly key: Uint8Array;

  constructor(
    secret: string | Uint8Array,
    private readonly ttlSeconds: number,
  ) {
    const key = typeof secret === 'string' ? new TextEncoder().encode(secret) : secret;

    if (!(key instanceof Uint8Array) || key.length < 32)
      throw new TypeError(
        'McpModule: requestStateSecret must be at least 32 bytes (or characters)',
      );

    if (!Number.isFinite(ttlSeconds) || ttlSeconds <= 0)
      throw new TypeError('McpModule: requestStateTtl must be a positive number of seconds');

    this.key = key;
  }

  private mac(data: string): Buffer {
    return new Bun.CryptoHasher('sha256', this.key).update(data).digest();
  }

  sign(value: unknown, binding: StateBinding): string {
    const payload: Payload = {
      v: value,
      t: binding.target,
      ...(binding.principal !== undefined && { p: binding.principal }),
      e: Math.floor(Date.now() / 1000) + this.ttlSeconds,
    };
    const data = Buffer.from(JSON.stringify(payload)).toString('base64url');

    return `${data}.${this.mac(data).toString('base64url')}`;
  }

  /** The value, or a reason it is refused (tampered, expired, issued for another request or principal). */
  verify(
    state: string,
    binding: StateBinding,
  ): { ok: true; value: unknown } | { ok: false; reason: string } {
    const dot = state.indexOf('.');

    if (dot <= 0) return { ok: false, reason: 'malformed' };

    const data = state.slice(0, dot);
    const given = Buffer.from(state.slice(dot + 1), 'base64url');
    const expected = this.mac(data);

    if (given.length !== expected.length || !timingSafeEqual(given, expected))
      return { ok: false, reason: 'bad signature' };

    let payload: Payload;

    try {
      payload = JSON.parse(Buffer.from(data, 'base64url').toString('utf8')) as Payload;
    } catch {
      return { ok: false, reason: 'malformed' };
    }

    if (payload.e < Math.floor(Date.now() / 1000)) return { ok: false, reason: 'expired' };

    if (payload.t !== binding.target) return { ok: false, reason: 'issued for another request' };

    if (payload.p !== binding.principal)
      return { ok: false, reason: 'issued to another principal' };

    return { ok: true, value: payload.v };
  }
}
