import { afterEach, describe, expect, test } from 'bun:test';
import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import { EventEmitter, EventsModule } from 'bunavel/events';
import {
  AnonymousNotifiable,
  Notification,
  NotificationChannelError,
  NotificationError,
  NotificationEvents,
  NotificationFailedError,
  NotificationService,
  NotificationsModule,
  testChannel,
  type NotificationChannel,
  type NotificationEvent,
} from 'bunavel/notifications';
import { OrderShipped, ada, boot, closeApps, grace, quiet } from './fixtures/notifications';

afterEach(closeApps);

async function setUp(channels: NotificationChannel[], extra: { timeout?: number } = {}) {
  const events: NotificationEvent[] = [];
  const app = await boot([
    NotificationsModule.forRoot({
      channels,
      logger: quiet,
      onEvent: (e) => events.push(e),
      ...extra,
    }),
  ]);

  return { app, events, notifications: app.get(NotificationService) };
}

describe('send()', () => {
  test('renders each channel from its to<Channel>() method and delivers it', async () => {
    const mail = testChannel('mail');
    const push = testChannel('push');
    const { notifications, events } = await setUp([mail, push]);
    const [result] = await notifications.send(ada, new OrderShipped('o-1', ['mail', 'push']));

    expect(result!.ok).toBe(true);
    expect(result!.type).toBe('order.shipped');
    expect(result!.channels.map((c) => [c.channel, c.status])).toEqual([
      ['mail', 'sent'],
      ['push', 'sent'],
    ]);
    expect(mail.last?.message).toMatchObject({ subject: 'Order o-1 shipped' });
    expect(push.last?.message).toEqual({ user: 1, title: 'Shipped o-1' });
    // One id per notifiable, shared by its channels.
    expect(mail.last?.id).toBe(result!.id);
    expect(push.last?.id).toBe(result!.id);
    expect(events.map((e) => [e.type, e.channel])).toEqual([
      ['sent', 'mail'],
      ['sent', 'push'],
    ]);
  });

  test('several notifiables get a result each, in order, with their own ids', async () => {
    const mail = testChannel('mail');
    const { notifications } = await setUp([mail]);
    const results = await notifications.send([ada, grace], new OrderShipped('o-2', ['mail']));

    expect(results.map((r) => r.notifiable)).toEqual([ada, grace]);
    expect(new Set(results.map((r) => r.id)).size).toBe(2);
    expect(mail.sent).toHaveLength(2);
  });

  test('a channel whose method returns undefined is skipped', async () => {
    class Quiet extends Notification {
      via() {
        return ['mail', 'push'];
      }

      toMail() {
        return undefined;
      }

      toChannel(channel: string) {
        return channel === 'push' ? { hello: true } : undefined;
      }
    }
    const mail = testChannel('mail');
    const push = testChannel('push');
    const { notifications } = await setUp([mail, push]);
    const [result] = await notifications.send(ada, new Quiet());

    expect(result!.channels.map((c) => c.status)).toEqual(['skipped', 'sent']);
    expect(push.last?.message).toEqual({ hello: true });
    expect(result!.type).toBe('Quiet');
  });

  test('duplicate channel names in via() deliver once', async () => {
    const mail = testChannel('mail');
    const { notifications } = await setUp([mail]);
    const [result] = await notifications.send(ada, new OrderShipped('o-3', ['mail', 'mail']));

    expect(result!.channels).toHaveLength(1);
    expect(mail.sent).toHaveLength(1);
  });

  test('an unknown channel throws before anything is sent', async () => {
    const mail = testChannel('mail');
    const { notifications } = await setUp([mail]);

    await expect(
      notifications.send([ada, grace], new OrderShipped('o-4', ['mail', 'pigeon'])),
    ).rejects.toThrow(
      /picked channel "pigeon", which isn't registered \(NotificationsModule channels: mail\)/,
    );
    expect(mail.calls).toBe(0);
  });

  test('a queued notification without a queue throws', async () => {
    const { notifications } = await setUp([testChannel('mail')]);

    await expect(
      notifications.send(ada, new OrderShipped('o-5', ['mail']), { queue: true }),
    ).rejects.toThrow(NotificationError);
  });
});

describe('failure isolation', () => {
  test('one channel failing does not stop the others; the error is in the result and an event', async () => {
    const mail = testChannel('mail').failNext(
      new NotificationChannelError('mail', 'boom', { status: 503 }),
    );
    const push = testChannel('push');
    const { notifications, events } = await setUp([mail, push]);
    const [result] = await notifications.send(ada, new OrderShipped('o-6', ['mail', 'push']));

    expect(result!.ok).toBe(false);
    expect(result!.channels[0]).toMatchObject({ channel: 'mail', status: 'failed' });
    expect((result!.channels[0]!.error as NotificationChannelError).status).toBe(503);
    expect(result!.channels[1]).toMatchObject({ channel: 'push', status: 'sent' });
    expect(push.sent).toHaveLength(1);

    const failed = events.find((e) => e.type === 'failed');

    expect(failed).toMatchObject({
      channel: 'mail',
      queued: false,
      willRetry: false,
      notifiable: ada,
    });
  });

  test('a render that throws fails only its channel', async () => {
    class Broken extends OrderShipped {
      override toMail(): never {
        throw new Error('template exploded');
      }
    }
    const push = testChannel('push');
    const { notifications } = await setUp([testChannel('mail'), push]);
    const [result] = await notifications.send(ada, new Broken('o-7', ['mail', 'push']));

    expect((result!.channels[0]!.error as Error).message).toBe('template exploded');
    expect(result!.channels[1]!.status).toBe('sent');
  });

  test('throwOnFailure rejects after every channel had its try, with every result', async () => {
    const mail = testChannel('mail').failNext();
    const push = testChannel('push');
    const { notifications } = await setUp([mail, push]);
    const error = await notifications
      .send(ada, new OrderShipped('o-8', ['mail', 'push']), { throwOnFailure: true })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(NotificationFailedError);
    expect((error as NotificationFailedError).message).toContain(
      'failed on 1 channel (first: mail: mail: simulated failure)',
    );
    expect((error as NotificationFailedError).results[0]!.channels[1]!.status).toBe('sent');
    expect(push.sent).toHaveLength(1);
  });

  test('a channel that ignores its signal is cut off at the timeout', async () => {
    const hang: NotificationChannel = { name: 'push', send: () => new Promise(() => {}) };
    const { notifications } = await setUp([hang, testChannel('mail')], { timeout: 50 });
    const [result] = await notifications.send(ada, new OrderShipped('o-9', ['push', 'mail']));

    expect(result!.channels[0]!.status).toBe('failed');
    expect((result!.channels[0]!.error as Error).name).toBe('TimeoutError');
    expect(result!.channels[1]!.status).toBe('sent');
  });

  test('a throwing event subscriber is logged, never fails the send', async () => {
    const errors: unknown[] = [];
    const app = await boot([
      NotificationsModule.forRoot({
        channels: [testChannel('mail')],
        logger: { ...quiet, error: (_m, e) => errors.push(e) },
        onEvent: () => {
          throw new Error('bad listener');
        },
      }),
    ]);
    const [result] = await app
      .get(NotificationService)
      .send(ada, new OrderShipped('o-10', ['mail']));

    expect(result!.ok).toBe(true);
    expect((errors[0] as Error).message).toBe('bad listener');
  });
});

describe('routing and recipients', () => {
  test('AnonymousNotifiable routes by channel', async () => {
    const ops = new AnonymousNotifiable({ mail: 'ops@acme.dev' }).route('sms', '+15551112222');

    expect(ops.routeNotificationFor('mail')).toBe('ops@acme.dev');
    expect(ops.routeNotificationFor('sms')).toBe('+15551112222');
    expect(ops.routeNotificationFor('slack')).toBeUndefined();
  });
});

describe('events', () => {
  test('go to on() listeners, diagnostics_channel and bunavel/events', async () => {
    const seen: string[] = [];
    const published: unknown[] = [];
    const onPublish = (message: unknown) => published.push(message);

    subscribe('bunavel:notifications:sent', onPublish);

    try {
      const app = await boot([
        EventsModule.forRoot(),
        NotificationsModule.forRoot({ channels: [testChannel('mail')], logger: quiet }),
      ]);

      app.get(NotificationEvents).on((e) => seen.push(`listener:${e.type}`));
      app.get(EventEmitter).on('notifications.sent', () => {
        seen.push('emitter:sent');
      });
      await app.get(NotificationService).send(ada, new OrderShipped('o-11', ['mail']));
      await Bun.sleep(0);

      expect(seen).toEqual(['listener:sent', 'emitter:sent']);
      expect(published).toHaveLength(1);
    } finally {
      unsubscribe('bunavel:notifications:sent', onPublish);
    }
  });
});
