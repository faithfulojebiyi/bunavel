import type { DestinationPolicyOptions } from './destination-policy-options.interface';

/**
 * The webhook channel's options. URLs must be https on public addresses unless the destination
 * options say otherwise (`allowHttp`, `allowPrivateNetworks`).
 */
export interface WebhookChannelOptions extends DestinationPolicyOptions {
  /** The URL used when neither the message nor the notifiable gives one. */
  url?: string;
  /**
   * Sign requests the Standard Webhooks way (`webhook-id`, `webhook-timestamp`,
   * `webhook-signature`), as `bunavel/webhooks` verifies them: a `whsec_` secret, or a function
   * returning the secret of a URL (undefined sends it unsigned). Read at send time, so secrets
   * are never stored in queued jobs.
   */
  secret?: string | ((url: string) => string | undefined | Promise<string | undefined>);
  /** Headers sent with every request. Added at send time, so they are never stored in jobs. */
  headers?: Readonly<Record<string, string>>;
}
