import { NotificationChannelError } from '../errors/notification-channel.error';
import type { SmsContext } from '../interfaces/sms-context.interface';
import type { SmsDelivery } from '../interfaces/sms-delivery.interface';
import type { SmsProvider } from '../interfaces/sms-provider.interface';
import type { SmsResult } from '../interfaces/sms-result.interface';
import type { TwilioOptions } from '../interfaces/twilio-options.interface';
import { describeTwilioError } from '../utils/describe-twilio-error';
import { post } from '../utils/post';

/**
 * Twilio's Programmable Messaging over fetch: `POST /2010-04-01/Accounts/{sid}/Messages.json`,
 * form-encoded, with HTTP Basic auth. The result's `id` is the message SID.
 */
export class TwilioProvider implements SmsProvider {
  readonly name = 'twilio';
  private readonly url: string;
  private readonly authorization: string;

  constructor(private readonly options: TwilioOptions) {
    const o = options as Partial<TwilioOptions> | undefined;

    if (typeof o?.accountSid !== 'string' || o.accountSid === '')
      throw new TypeError('twilio(): accountSid is required');

    if (typeof o.authToken !== 'string' || o.authToken === '')
      throw new TypeError('twilio(): authToken is required');

    // One default sender, so it's clear which one a message goes out from.
    if (o.from !== undefined && o.messagingServiceSid !== undefined)
      throw new TypeError('twilio(): set from or messagingServiceSid, not both');

    let base = o.baseUrl ?? 'https://api.twilio.com';

    while (base.endsWith('/')) base = base.slice(0, -1);

    this.url = `${base}/2010-04-01/Accounts/${encodeURIComponent(o.accountSid)}/Messages.json`;
    this.authorization = `Basic ${btoa(`${o.apiKeySid ?? o.accountSid}:${o.authToken}`)}`;
  }

  /** A message's own `from` wins over the provider's sender (number or Messaging Service). */
  async send(message: SmsDelivery, context: SmsContext): Promise<SmsResult> {
    const from = message.from ?? this.options.from;
    const form = new URLSearchParams({ To: message.to, Body: message.body });

    if (from !== undefined) form.set('From', from);
    else if (this.options.messagingServiceSid !== undefined)
      form.set('MessagingServiceSid', this.options.messagingServiceSid);
    else
      throw new NotificationChannelError(
        'sms',
        'twilio: no sender: set from or messagingServiceSid in twilio(), or from in toSms()',
        { retryable: false },
      );

    const { body } = await post('sms', this.url, {
      body: form.toString(),
      headers: {
        authorization: this.authorization,
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json',
      },
      signal: context.signal,
      describe: describeTwilioError,
    });
    const sid = (body as { sid?: unknown } | null)?.sid;

    return { ...(typeof sid === 'string' ? { id: sid } : {}), response: body };
  }
}

/** Twilio as the SMS channel's provider. */
export function twilio(options: TwilioOptions): TwilioProvider {
  return new TwilioProvider(options);
}
