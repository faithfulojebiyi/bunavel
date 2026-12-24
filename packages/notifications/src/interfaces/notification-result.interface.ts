import type { Notifiable } from '../notifications.types';
import type { ChannelOutcome } from './channel-outcome.interface';

/** The outcome of one notification for one notifiable. */
export interface NotificationResult {
  /** The notification's id (a UUIDv7), shared by its channels: the database row's id, the webhook's id. */
  readonly id: string;
  readonly type: string;
  readonly notifiable: Notifiable;
  /** One per channel `via()` returned, in that order. */
  readonly channels: readonly ChannelOutcome[];
  /** False when any channel failed. */
  readonly ok: boolean;
}
