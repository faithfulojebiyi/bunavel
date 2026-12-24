/** A text message as a provider receives it, the recipient resolved. */
export interface SmsDelivery {
  readonly to: string;
  readonly body: string;
  readonly from?: string;
}
