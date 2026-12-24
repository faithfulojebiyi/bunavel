/** A text message. */
export interface SmsMessage {
  body: string;
  /** The recipient's number (E.164, `+15551234567`). Default: the notifiable's sms route or `phone`. */
  to?: string;
  /** The sender. Default: the provider's. */
  from?: string;
}
