/** A message for a Slack incoming webhook. */
export interface SlackMessage {
  /** The text, also the notification's fallback when `blocks` are given. Required by Slack. */
  text: string;
  /** Block Kit blocks, sent as given. */
  blocks?: readonly Readonly<Record<string, unknown>>[];
  /** Reply in the thread of the message with this `ts`. */
  threadTs?: string;
  /** Other fields of the payload (`unfurl_links`...), merged in as is. */
  extra?: Readonly<Record<string, unknown>>;
  /** The webhook URL. Default: the notifiable's slack route, then `slackChannel({ webhookUrl })`. */
  webhookUrl?: string;
}
