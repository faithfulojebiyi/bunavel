import type { SlackMessage } from './slack-message.interface';

/** A Slack message with its webhook URL resolved: what the channel sends and a job carries. */
export interface SlackDelivery extends SlackMessage {
  webhookUrl: string;
}
