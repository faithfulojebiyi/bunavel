/** BullMQ job options for queued notifications, as in `@bunavel/queue` (`JobsOptions`). */
export interface NotificationJobOptions {
  delay?: number;
  attempts?: number;
  priority?: number;
  /**
   * Deduplicates the notification's jobs: each channel and notifiable gets
   * `<jobId>-<channel>-<notifiableType>-<id>` (type `'default'` when it names none), each part
   * URL-encoded with `-` as `%2D`, so two recipients never share an id. Every
   * notifiable needs an `id`: `send()` refuses one without (an AnonymousNotifiable) before
   * anything is queued.
   */
  jobId?: string;
  backoff?: number | { type: 'fixed' | 'exponential' | (string & {}); delay?: number };
  removeOnComplete?: boolean | number | { age?: number; count?: number };
  removeOnFail?: boolean | number | { age?: number; count?: number };
  [option: string]: unknown;
}
