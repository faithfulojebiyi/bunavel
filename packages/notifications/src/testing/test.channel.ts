import { NotificationChannelError } from '../errors/notification-channel.error';
import type { ChannelContext } from '../interfaces/channel-context.interface';
import type { DeliveredNotification } from '../interfaces/delivered-notification.interface';
import type { NotificationChannel } from '../interfaces/notification-channel.interface';

type Failure<M> = Error | ((message: M) => Error | undefined);

/**
 * A channel that records instead of delivering: nothing leaves the process. Register it under
 * the name of the channel it stands in for; messages are rendered as usual (`testChannel('sms')`
 * records what `toSms()` returns), without the real channel's routing.
 *
 *   const slack = testChannel('slack');
 *   NotificationsModule.forRoot({ channels: [slack] });
 *   expect(slack.last?.message).toMatchObject({ text: 'Deploy finished' });
 */
export class TestChannel<M = unknown> implements NotificationChannel<M> {
  /** Everything accepted, oldest first. */
  readonly sent: DeliveredNotification<M>[] = [];
  /** Calls made, failed ones included. */
  calls = 0;
  /** Set it to act as a channel whose receiver deduplicates (queued unknown outcomes retry). */
  idempotent = false;
  private readonly failures: Failure<M>[] = [];

  constructor(readonly name = 'test') {}

  /** The most recent message, if any. */
  get last(): DeliveredNotification<M> | undefined {
    return this.sent.at(-1);
  }

  /** The messages of notifications of this type. */
  ofType(type: string): DeliveredNotification<M>[] {
    return this.sent.filter((s) => s.type === type);
  }

  /** Forget everything sent and any queued failures. */
  clear(): void {
    this.sent.length = 0;
    this.failures.length = 0;
    this.calls = 0;
  }

  /**
   * Make the next call fail with this error (queue several for several calls). A function
   * decides per message and returns undefined to let it through.
   */
  failNext(error: Failure<M> = new NotificationChannelError(this.name, 'simulated failure')): this {
    this.failures.push(error);

    return this;
  }

  async send(message: M, context: ChannelContext): Promise<{ id: string }> {
    this.calls++;
    context.signal.throwIfAborted();

    const next = this.failures[0];

    if (next) {
      const error = typeof next === 'function' ? next(message) : next;

      if (typeof next !== 'function' || error) this.failures.shift();

      if (error) throw error;
    }

    this.sent.push({
      id: context.id,
      type: context.type,
      message,
      attempt: context.attempt,
      queued: context.queued,
    });

    return { id: context.id };
  }
}

/** A recording channel for tests; see `TestChannel`. */
export function testChannel<M = unknown>(name?: string): TestChannel<M> {
  return new TestChannel<M>(name);
}
