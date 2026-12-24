import { inject } from '@bunavel/core';
import { NotificationError } from './errors/notification.error';
import { NotificationChannelError } from './errors/notification-channel.error';
import { NotificationFailedError } from './errors/notification-failed.error';
import { NotificationEvents } from './events/notification-events';
import type { AttemptRunner } from './interfaces/attempt-runner.interface';
import type { ChannelOutcome } from './interfaces/channel-outcome.interface';
import type { NotificationChannel } from './interfaces/notification-channel.interface';
import type { NotificationDelivery } from './interfaces/notification-delivery.interface';
import type { NotificationJob } from './interfaces/notification-job.interface';
import type { NotificationResult } from './interfaces/notification-result.interface';
import type { SendNotificationOptions } from './interfaces/send-notification-options.interface';
import type { Notification } from './notification';
import { NOTIFICATIONS_OPTIONS, NOTIFICATIONS_QUEUE } from './notifications.constants';
import type { Notifiable } from './notifications.types';
import { attemptRunner } from './utils/attempt-runner';
import { bindChannels } from './utils/bind-channels';
import { buildMessage } from './utils/build-message';
import { isRetryable } from './utils/is-retryable';
import { jobOptionsFor } from './utils/job-options-for';
import { notifiableKey } from './utils/notifiable-key';
import { notificationType } from './utils/notification-type';
import { planChannels } from './utils/plan-channels';

/**
 * Sends notifications over the channels NotificationsModule registered. Inject it
 * (`inject(NotificationService)`) and `send(user, new OrderShipped(order))`.
 *
 * Every channel is tried on its own: one that fails (or throws while rendering) doesn't stop
 * the others. Failures are in the results and the `failed` events; `send()` itself rejects only
 * for mistakes found before anything is sent (an unknown channel, no queue for a queued
 * notification), or with `throwOnFailure`.
 */
export class NotificationService {
  private readonly options = inject(NOTIFICATIONS_OPTIONS);
  private readonly events = inject(NotificationEvents);
  private readonly link = inject(NOTIFICATIONS_QUEUE, { optional: true });
  private readonly bound = bindChannels(this.options.channels, (token) =>
    inject(token, { optional: true }),
  );

  /** The registered channel names. */
  get channels(): readonly string[] {
    return [...this.bound.keys()];
  }

  /** A registered channel, as this app uses it. */
  channel(name: string): NotificationChannel | undefined {
    return this.bound.get(name);
  }

  /**
   * Sends `notification` to each notifiable over the channels its `via()` picks, at most
   * `concurrency` steps at a time. Resolves with one result per notifiable, in order. Queued
   * notifications (the notification's `queue`, or `options.queue`) are rendered now and
   * delivered by a worker.
   */
  async send<N extends Notifiable>(
    notifiables: N | readonly N[],
    notification: Notification<N>,
    options: SendNotificationOptions = {},
  ): Promise<NotificationResult[]> {
    const list = (Array.isArray(notifiables) ? notifiables : [notifiables]) as readonly N[];
    const type = notificationType(notification);
    const queued = options.queue ?? Boolean(notification.queue);

    if (queued && !this.link)
      throw new NotificationError(
        `${type} is queued, which needs a queue: NotificationsModule.forRoot({ ..., queue: {} }) ` +
          'with QueueModule.forRoot() (bunavel/queue)',
      );

    // A jobId is made unique per notifiable from its id: one without can't share it safely.
    if (queued && typeof notification.queue === 'object' && notification.queue.jobId !== undefined)
      for (const notifiable of list)
        if (notifiableKey(notifiable) === undefined)
          throw new NotificationError(
            `${type} has a queue jobId, which needs every notifiable to have an id ` +
              '(an AnonymousNotifiable has none): leave jobId out, or give the notifiable an id',
          );

    options.signal?.throwIfAborted();
    const run = attemptRunner(this.options.concurrency, this.options.timeout, options.signal);
    const plans = await planChannels(list, notification, type, this.bound, run);
    const results = await Promise.all(
      plans.map(async ({ notifiable, channels }): Promise<NotificationResult> => {
        const delivery: NotificationDelivery = {
          id: Bun.randomUUIDv7(),
          type,
          notifiable,
          notification: notification as Notification,
        };
        const outcomes = await Promise.all(
          channels.map((name) => this.attempt(this.bound.get(name)!, delivery, queued, run)),
        );

        return {
          id: delivery.id,
          type,
          notifiable,
          channels: outcomes,
          ok: outcomes.every((c) => c.status !== 'failed'),
        };
      }),
    );

    if (options.throwOnFailure && results.some((r) => !r.ok))
      throw new NotificationFailedError(results);

    return results;
  }

  /** @internal Delivers a queued job's message (the built-in processor calls it). */
  async deliverJob(job: NotificationJob, signal?: AbortSignal): Promise<unknown> {
    const { data } = job;
    const channel = this.bound.get(data.channel);
    const attempt = job.attemptsMade + 1;
    const started = performance.now();
    const base = { id: data.id, notification: data.type, channel: data.channel };
    const run = attemptRunner(1, this.options.timeout, signal);

    try {
      const response = await run(async (attemptSignal) => {
        if (!channel)
          throw new NotificationChannelError(
            data.channel,
            `no channel named "${data.channel}" is registered in this app`,
            { retryable: false },
          );

        const message = channel.deserialize ? channel.deserialize(data.message) : data.message;
        const context = { id: data.id, type: data.type, signal: attemptSignal };

        return channel.send(message, { ...context, attempt, queued: true });
      });

      this.events.emit({
        ...base,
        type: 'sent',
        notifiable: undefined,
        response,
        queued: true,
        attempt,
        durationMs: Math.round(performance.now() - started),
      });

      return response;
    } catch (error) {
      const willRetry =
        channel !== undefined && isRetryable(channel, error) && attempt < (job.opts?.attempts ?? 1);

      this.events.emit({
        ...base,
        type: 'failed',
        notifiable: undefined,
        error,
        queued: true,
        attempt,
        willRetry,
      });

      throw error;
    }
  }

  /** @internal Whether a queued job that failed with `error` may be retried. */
  retryable(channelName: string, error: unknown): boolean {
    const channel = this.bound.get(channelName);

    return channel !== undefined && isRetryable(channel, error);
  }

  /** Runs each channel's `init()` (the database channel creates its table). */
  async onModuleInit(): Promise<void> {
    await Promise.all([...this.bound.values()].map(async (c) => c.init?.()));
  }

  /** Runs each channel's `close()`. */
  async onApplicationShutdown(): Promise<void> {
    await Promise.all([...this.bound.values()].map(async (c) => c.close?.()));
  }

  /**
   * One channel for one notifiable: render, then send it or add its job, all within one attempt
   * (a concurrency slot and the timeout, which starts here).
   */
  private async attempt(
    channel: NotificationChannel,
    delivery: NotificationDelivery,
    queued: boolean,
    run: AttemptRunner,
  ): Promise<ChannelOutcome> {
    const { id, type, notifiable, notification } = delivery;
    const base = { id, notification: type, channel: channel.name, notifiable };
    const started = performance.now();

    try {
      const outcome = await run(async (signal): Promise<ChannelOutcome> => {
        const context = { id, type, signal };
        const message = await buildMessage(channel, notification, notifiable, context);

        // A render that outlived the timeout or an abort: send() already reported the failure.
        signal.throwIfAborted();

        if (message === undefined) return { channel: channel.name, status: 'skipped' };

        if (!queued) {
          const response = await channel.send(message, { ...context, attempt: 1, queued: false });

          return { channel: channel.name, status: 'sent', response };
        }

        const serialized: unknown = channel.serialize ? await channel.serialize(message) : message;

        signal.throwIfAborted();
        const options = jobOptionsFor(notification.queue, channel.name, notifiableKey(notifiable));
        const job = await this.link!.add(
          'deliver',
          { v: 1, id, type, channel: channel.name, message: serialized },
          options,
        );

        return {
          channel: channel.name,
          status: 'queued',
          ...(job.id === undefined ? {} : { jobId: job.id }),
        };
      });

      if (outcome.status === 'sent')
        this.events.emit({
          ...base,
          type: 'sent',
          response: outcome.response,
          queued: false,
          attempt: 1,
          durationMs: Math.round(performance.now() - started),
        });
      else if (outcome.status === 'queued')
        this.events.emit({ ...base, type: 'queued', jobId: outcome.jobId });

      return outcome;
    } catch (error) {
      this.events.emit({
        ...base,
        type: 'failed',
        error,
        queued: false,
        attempt: 1,
        willRetry: false,
      });

      return { channel: channel.name, status: 'failed', error };
    }
  }
}
