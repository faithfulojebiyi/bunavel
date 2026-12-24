/** What an SMS provider returns: its message id when it has one, and anything else to keep. */
export interface SmsResult {
  readonly id?: string;
  readonly response?: unknown;
}
