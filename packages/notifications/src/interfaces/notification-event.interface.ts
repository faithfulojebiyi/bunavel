import type { NotificationFailedEvent } from './notification-failed-event.interface';
import type { NotificationQueuedEvent } from './notification-queued-event.interface';
import type { NotificationSentEvent } from './notification-sent-event.interface';

/**
 * What the package reports, per channel: to `onEvent`, `NotificationEvents.on()` listeners,
 * the `node:diagnostics_channel` channel `bunavel:notifications:<type>`, and `@bunavel/events`
 * as `notifications.<type>` when EventsModule is registered.
 */
export type NotificationEvent =
  NotificationSentEvent | NotificationFailedEvent | NotificationQueuedEvent;

export type NotificationEventType = NotificationEvent['type'];
