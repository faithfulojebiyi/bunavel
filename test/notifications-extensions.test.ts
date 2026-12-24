import { afterEach, describe, expect, test } from 'bun:test';
import { InjectionToken, Module, inject } from 'bunavel';
import {
  NotificationChannelError,
  NotificationFake,
  NotificationService,
  NotificationsModule,
  testChannel,
  type NotificationChannel,
  type NotificationEvent,
} from 'bunavel/notifications';
import { Test } from 'bunavel/testing';
import {
  OrderShipped,
  ada,
  boot,
  closeApps,
  grace,
  quiet,
  type User,
} from './fixtures/notifications';

afterEach(closeApps);

async function setUp(channels: NotificationChannel[]) {
  const events: NotificationEvent[] = [];
  const app = await boot([
    NotificationsModule.forRoot({ channels, logger: quiet, onEvent: (e) => events.push(e) }),
  ]);

  return { app, events, notifications: app.get(NotificationService) };
}

describe('custom channels', () => {
  test('bind() gets the app’s providers; build/serialize hooks are optional', async () => {
    const seen: unknown[] = [];
    const PUSH_KEY = new InjectionToken<string>('PUSH_KEY');

    @Module({ providers: [{ provide: PUSH_KEY, useValue: 'k-123' }], exports: [PUSH_KEY] })
    class PushConfig {}

    const push: NotificationChannel<{ title: string }> = {
      name: 'push',
      bind(resolve) {
        const key = resolve(PUSH_KEY);

        return { ...this, bind: undefined, send: async (m) => seen.push([key, m.title]) };
      },
      send: async () => {
        throw new Error('unbound');
      },
    };
    const app = await boot([
      { module: PushConfig, global: true },
      NotificationsModule.forRoot({ channels: [push], logger: quiet }),
    ]);
    const [result] = await app
      .get(NotificationService)
      .send(ada, new OrderShipped('o-12', ['push']));

    expect(result!.ok).toBe(true);
    expect(seen).toEqual([['k-123', 'Shipped o-12']]);
  });

  test('options are checked where forRoot() is called', () => {
    expect(() =>
      NotificationsModule.forRoot({ channels: [testChannel('a'), testChannel('a')] }),
    ).toThrow('two channels are named "a"');
    expect(() => NotificationsModule.forRoot({ channels: [testChannel()], timeout: 0 })).toThrow(
      'timeout',
    );
    expect(() =>
      NotificationsModule.forRoot({ channels: [{ name: 'x' } as unknown as NotificationChannel] }),
    ).toThrow('send() method');
  });

  test('forRootAsync() builds the options from a factory', async () => {
    const mail = testChannel('mail');
    const app = await boot([
      NotificationsModule.forRootAsync({
        useFactory: async () => ({ channels: [mail], logger: quiet }),
      }),
    ]);

    await app.get(NotificationService).send(ada, new OrderShipped('o-13', ['mail']));
    expect(mail.sent).toHaveLength(1);
  });
});

describe('deliverJob() (what the queue processor runs)', () => {
  test('delivers a serialized message, and says whether a failure is worth a retry', async () => {
    const push = testChannel('push');
    const { notifications, events } = await setUp([push]);
    const job = (message: unknown, attemptsMade = 0) => ({
      data: { v: 1 as const, id: 'n-1', type: 't', channel: 'push', message },
      attemptsMade,
      opts: { attempts: 3 },
    });

    await notifications.deliverJob(job({ a: 1 }, 1));
    expect(push.last).toMatchObject({ id: 'n-1', message: { a: 1 }, attempt: 2, queued: true });

    push.failNext(new NotificationChannelError('push', 'rejected', { retryable: false }));
    const permanent = await notifications.deliverJob(job({ a: 2 })).catch((e: unknown) => e);

    expect(notifications.retryable('push', permanent)).toBe(false);
    expect(events.at(-1)).toMatchObject({ type: 'failed', willRetry: false, queued: true });

    push.failNext(new NotificationChannelError('push', 'later'));
    const transient = await notifications.deliverJob(job({ a: 3 })).catch((e: unknown) => e);

    expect(notifications.retryable('push', transient)).toBe(true);
    expect(events.at(-1)).toMatchObject({ type: 'failed', willRetry: true });

    const missing = await notifications
      .deliverJob({ ...job({}), data: { ...job({}).data, channel: 'gone' } })
      .catch((e: unknown) => e);

    expect((missing as Error).message).toContain('no channel named "gone"');
    expect(notifications.retryable('gone', missing)).toBe(false);
  });
});

describe('NotificationFake', () => {
  test('records rendered messages instead of sending, as a stand-in for NotificationService', async () => {
    class Orders {
      private readonly notifications = inject(NotificationService);

      ship(user: User) {
        return this.notifications.send(user, new OrderShipped('o-14', ['mail', 'sms']));
      }
    }
    @Module({
      imports: [
        NotificationsModule.forRoot({
          channels: [testChannel('mail'), testChannel('sms')],
          logger: quiet,
        }),
      ],
      providers: [Orders],
    })
    class App {}
    const fake = new NotificationFake();
    const moduleRef = await Test.createTestingModule({ imports: [App] })
      .overrideProvider(NotificationService)
      .useValue(fake.asService())
      .compile();

    try {
      await moduleRef.get(Orders).ship(ada);

      expect(fake.sentOf(OrderShipped)).toHaveLength(1);
      expect(fake.sentOf('order.shipped')).toHaveLength(1);
      expect(fake.sentTo(ada)[0]!.messages.sms).toBe('Order o-14 shipped');
      expect(fake.sentTo(grace)).toEqual([]);
      fake.clear();
      expect(fake.sent).toEqual([]);
    } finally {
      await moduleRef.close();
    }
  });
});
