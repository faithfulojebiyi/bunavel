/** What an SMS provider gets with each message. */
export interface SmsContext {
  /** Aborts on the channel's timeout or the caller's signal. */
  readonly signal: AbortSignal;
  /** Stable across retries of one notification: send it where the provider deduplicates. */
  readonly idempotencyKey: string;
}
