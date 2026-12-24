import type { SmsProvider } from './sms-provider.interface';

export interface SmsChannelOptions {
  /** Who sends the messages: `twilio({ ... })`, or your own `SmsProvider`. */
  provider: SmsProvider;
}
