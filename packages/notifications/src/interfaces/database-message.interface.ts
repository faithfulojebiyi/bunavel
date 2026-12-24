import type { JsonObject } from '../notifications.types';

/** The row the database channel inserts: the message it builds, and a queued job carries. */
export interface DatabaseMessage {
  readonly id: string;
  readonly type: string;
  readonly notifiableType: string;
  readonly notifiableId: string;
  readonly data: JsonObject;
  /** When it was sent (epoch ms): the row's `created_at`, even when a worker inserts it later. */
  readonly createdAt: number;
}
