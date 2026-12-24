import type { SmsContext } from './sms-context.interface';
import type { SmsDelivery } from './sms-delivery.interface';
import type { SmsResult } from './sms-result.interface';

/**
 * Sends text messages for `smsChannel()`. `twilio()` is built in; another provider is an
 * object with a name and a `send()`. Throw a `NotificationChannelError` (`retryable: false`
 * for a rejection that won't change) when it fails.
 */
export interface SmsProvider {
  readonly name: string;
  send(message: SmsDelivery, context: SmsContext): Promise<SmsResult>;
}
