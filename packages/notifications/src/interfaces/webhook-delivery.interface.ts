/**
 * A webhook ready to POST: what the channel sends and a queued job carries. Only the message's
 * own headers: the channel's headers and secret are added at send time, never stored.
 */
export interface WebhookDelivery {
  readonly url: string;
  /** The JSON body, as sent and signed. */
  readonly body: string;
  /** The headers `toWebhook()` returned. */
  readonly headers: Readonly<Record<string, string>>;
}
