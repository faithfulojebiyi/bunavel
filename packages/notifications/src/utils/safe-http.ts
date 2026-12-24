import {
  HttpWebhookTransport,
  InvalidWebhookEndpointError,
  UrlPolicy,
} from '@bunavel/webhooks/security';
import { NotificationChannelError } from '../errors/notification-channel.error';
import type { DestinationPolicyOptions } from '../interfaces/destination-policy-options.interface';
import type { PostOptions } from '../interfaces/post-options.interface';
import { MAX_RESPONSE_BYTES, USER_AGENT } from '../notifications.constants';
import { httpFailure } from './http-failure';
import { networkFailure } from './network-failure';
import { parseBody } from './parse-body';
import { refusedUrlMessage } from './refused-url-message';

/**
 * POSTs to URLs that come from messages, notifiables or options, with `bunavel/webhooks`' SSRF
 * policy: `check()` refuses a URL when it is rendered, and `post()` resolves the host, checks every
 * address again, and connects to the checked IP (no proxy, no redirects, at most 4096 bytes read).
 */
export class SafeHttp {
  private readonly policy: UrlPolicy;
  private readonly transport: HttpWebhookTransport;

  constructor(
    private readonly channel: string,
    options: DestinationPolicyOptions = {},
  ) {
    const policy = {
      allowHttp: options.allowHttp ?? false,
      allowPrivateNetworks: options.allowPrivateNetworks ?? false,
      allowedAddresses: options.allowedAddresses ?? [],
    };

    this.policy = new UrlPolicy(policy);
    this.transport = new HttpWebhookTransport({
      ...policy,
      ...(options.lookup === undefined ? {} : { lookup: options.lookup }),
      ...(options.ca === undefined ? {} : { ca: options.ca }),
    });
  }

  /** `value` as an allowed URL, or a non-retryable error naming `what`. */
  check(value: unknown, what: string): string {
    if (value === undefined || value === null || value === '')
      throw new NotificationChannelError(this.channel, `no ${what}`, { retryable: false });

    try {
      return this.policy.check(value);
    } catch (error) {
      if (!(error instanceof InvalidWebhookEndpointError)) throw error;

      throw new NotificationChannelError(this.channel, refusedUrlMessage(error), {
        retryable: false,
        cause: error,
      });
    }
  }

  async post(
    url: string,
    id: string,
    type: string,
    options: PostOptions,
  ): Promise<{ status: number; body: unknown }> {
    let res: { status: number; headers: Headers; body: string };

    try {
      res = await this.transport.send(
        {
          url,
          headers: { 'user-agent': USER_AGENT, ...options.headers },
          body: options.body,
          deliveryId: id,
          messageId: id,
          endpointId: this.channel,
          tenant: '',
          type,
          attempt: 1,
        },
        { signal: options.signal, maxResponseSize: MAX_RESPONSE_BYTES },
      );
    } catch (error) {
      throw networkFailure(this.channel, error);
    }

    const body = parseBody(res.body, res.headers.get('content-type'));

    if (res.status < 200 || res.status > 299)
      throw httpFailure(this.channel, res.status, '', body, options.describe?.(body));

    return { status: res.status, body };
  }
}
