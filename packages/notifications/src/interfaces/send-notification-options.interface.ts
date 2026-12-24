export interface SendNotificationOptions {
  /** Overrides the notification's `queue`: true queues it, false delivers it now. */
  queue?: boolean;
  /** Cancels deliveries in flight (not queued jobs). */
  signal?: AbortSignal;
  /**
   * Reject with `NotificationFailedError` (holding every result) when any channel failed,
   * after every channel had its try. Default false: failures are in the results.
   */
  throwOnFailure?: boolean;
}
