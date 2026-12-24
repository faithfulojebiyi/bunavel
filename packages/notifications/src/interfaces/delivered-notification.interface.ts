/** A message a `TestChannel` accepted. */
export interface DeliveredNotification<M = unknown> {
  /** The notification's id. */
  readonly id: string;
  /** The notification's type. */
  readonly type: string;
  readonly message: M;
  readonly attempt: number;
  readonly queued: boolean;
}
