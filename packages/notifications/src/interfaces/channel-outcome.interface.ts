import type { ChannelStatus } from '../notifications.types';

/** What happened on one channel for one notifiable. */
export interface ChannelOutcome {
  readonly channel: string;
  readonly status: ChannelStatus;
  /** `sent`: what the channel's `send()` resolved (the Mailer's `SendResult`, the provider's reply...). */
  readonly response?: unknown;
  /** `queued`: the job's id. */
  readonly jobId?: string;
  /** `failed`: why. Rendering, routing and delivery errors all land here; none is thrown. */
  readonly error?: unknown;
}
