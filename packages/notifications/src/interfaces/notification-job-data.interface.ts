/** One channel's delivery of one notification, as a queued job stores it. Plain JSON. */
export interface NotificationJobData {
  readonly v: 1;
  /** The notification's id. */
  readonly id: string;
  /** The notification's type. */
  readonly type: string;
  readonly channel: string;
  /** The channel's message, as its `serialize()` made it. */
  readonly message: unknown;
}
