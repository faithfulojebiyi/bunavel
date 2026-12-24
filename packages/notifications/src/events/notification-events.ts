import { channel, type Channel } from 'node:diagnostics_channel';
import { inject, ModuleRef, type Token } from '@bunavel/core';
import type { EventEmitterLike } from '../interfaces/event-emitter-like.interface';
import type { NotificationEvent } from '../interfaces/notification-event.interface';
import { CHANNEL_PREFIX, EVENT_PREFIX, NOTIFICATIONS_OPTIONS } from '../notifications.constants';
import { errorMessage } from '../utils/error-message';

const channels = new Map<string, Channel>();

const channelFor = (type: string): Channel => {
  let c = channels.get(type);

  if (!c) channels.set(type, (c = channel(`${CHANNEL_PREFIX}${type}`)));

  return c;
};

/**
 * Where notification events go: `onEvent`, `on()` listeners, `node:diagnostics_channel`
 * (`bunavel:notifications:<type>`), `@bunavel/events` as `notifications.<type>` when
 * EventsModule is registered, and the logger. A throwing subscriber is logged, never allowed to
 * fail the send that reported it.
 */
export class NotificationEvents {
  private readonly options = inject(NOTIFICATIONS_OPTIONS);
  private readonly moduleRef = inject(ModuleRef);
  private readonly listeners = new Set<(event: NotificationEvent) => void>();
  private emitter: EventEmitterLike | undefined;

  async onModuleInit(): Promise<void> {
    try {
      // @ts-ignore optional peer, may not be installed
      const mod = (await import('@bunavel/events')) as { EventEmitter: Token<EventEmitterLike> };

      for (const m of this.moduleRef.container.modules)
        if (m.records.has(mod.EventEmitter)) {
          this.emitter = m.get(mod.EventEmitter, { optional: true });
          break;
        }
    } catch {
      // @bunavel/events isn't installed: no forwarding.
    }
  }

  /** Subscribe; returns an unsubscribe function. */
  on(listener: (event: NotificationEvent) => void): () => void {
    this.listeners.add(listener);

    return () => this.listeners.delete(listener);
  }

  emit(event: NotificationEvent): void {
    this.log(event);
    const failed = (error: unknown) =>
      this.options.logger.error(`a notifications ${event.type} subscriber threw`, error);

    const call = (fn: (event: NotificationEvent) => unknown) => {
      try {
        const result = fn(event);

        // An async subscriber's rejection is logged, never left unhandled.
        if (typeof (result as PromiseLike<unknown> | undefined)?.then === 'function')
          (result as PromiseLike<unknown>).then(undefined, failed);
      } catch (error) {
        failed(error);
      }
    };

    if (this.options.onEvent) call(this.options.onEvent);

    for (const listener of this.listeners) call(listener);

    const c = channelFor(event.type);

    if (c.hasSubscribers) call((e) => c.publish(e));

    const emitter = this.emitter;

    if (emitter) call((e) => emitter.emit(`${EVENT_PREFIX}${e.type}`, e));
  }

  private log(event: NotificationEvent): void {
    const { logger } = this.options;
    const what = `${event.notification} ${event.id} via ${event.channel}`;

    switch (event.type) {
      case 'sent':
        logger.debug(`sent ${what} (${event.durationMs}ms)`);
        break;
      case 'queued':
        logger.debug(`queued ${what} (job ${event.jobId ?? '?'})`);
        break;
      case 'failed':
        logger.warn(
          `${what} failed${event.willRetry ? ', will retry' : ''}: ${errorMessage(event.error)}`,
        );
        break;
    }
  }
}
