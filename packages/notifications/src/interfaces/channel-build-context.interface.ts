/** What a channel's `build()` gets besides the notification and the notifiable. */
export interface ChannelBuildContext {
  /** The notification's id (a UUIDv7): one per notifiable, shared by its channels. */
  readonly id: string;
  /** The notification's type: its `type`, else its class name. */
  readonly type: string;
  /** Aborts on the module's `timeout` or the caller's signal; the attempt's clock starts with it. */
  readonly signal: AbortSignal;
}
