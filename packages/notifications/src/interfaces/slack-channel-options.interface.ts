import type { DestinationPolicyOptions } from './destination-policy-options.interface';

/**
 * The Slack channel's options. Webhook URLs must be https on public addresses unless the
 * destination options say otherwise (`allowHttp`, `allowPrivateNetworks`).
 */
export interface SlackChannelOptions extends DestinationPolicyOptions {
  /** The incoming webhook URL used when neither the message nor the notifiable gives one. */
  webhookUrl?: string;
}
