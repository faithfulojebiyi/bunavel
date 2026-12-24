import { afterEach, describe, expect, test } from 'bun:test';
import { RedisClient } from 'bun';
import { MailModule, testTransport } from 'bunavel/mail';
import {
  AnonymousNotifiable,
  NotificationChannelError,
  NotificationService,
  NotificationsModule,
  mailChannel,
  testChannel,
  type NotificationEvent,
  type NotificationChannel,
} from 'bunavel/notifications';
import { QueueModule, QueueRegistry } from 'bunavel/queue';
import {
  OrderShipped,
  QueuedOrderShipped,
  ada,
  boot,
  closeApps,
  grace,
  quiet,
} from './fixtures/notifications';

const REDIS_URL = process.env.TEST_REDIS_URL;

if (process.env.TEST_REQUIRE_SERVICES && !REDIS_URL)
  throw new Error('TEST_REDIS_URL is required when TEST_REQUIRE_SERVICES is set');

async function until(fn: () => boolean | Promise<boolean>, ms = 5000): Promise<void> {
  const end = Date.now() + ms;

  while (!(await fn())) {
    if (Date.now() > end) throw new Error('timed out waiting for condition');

    await Bun.sleep(10);
  }
}

describe.skipIf(!REDIS_URL)('queued notifications against a real Redis', () => {
  const prefixes: string[] = [];

  afterEach(async () => {
    await closeApps();

    const redis = new RedisClient(REDIS_URL!);

    for (const p of prefixes.splice(0)) {
      const keys = (await redis.send('KEYS', [`${p}:*`])) as string[];

      if (keys.length > 0) await redis.send('DEL', keys);
    }

    redis.close();
  });

  async function setUp(channels: NotificationChannel[], extra: unknown[] = []) {
    const prefix = `notif-test-${crypto.randomUUID().slice(0, 8)}`;
    const events: NotificationEvent[] = [];

    prefixes.push(prefix);
    const app = await boot([
      QueueModule.forRoot({ connection: REDIS_URL, prefix }),
      ...(extra as never[]),
      NotificationsModule.forRoot({
        channels,
        logger: quiet,
        onEvent: (e) => events.push(e),
        queue: { defaultJobOptions: { attempts: 3, backoff: { type: 'fixed', delay: 10 } } },
      }),
    ]);

    return {
      app,
      events,
      notifications: app.get(NotificationService),
      queue: app.get(QueueRegistry).getQueue('notifications')!,
    };
  }

  test('a queued notification renders now and a worker delivers one job per channel', async () => {
    const mail = testChannel('mail');
    const push = testChannel('push');
    const { notifications, events } = await setUp([mail, push]);
    const results = await notifications.send(
      [ada, grace],
      new QueuedOrderShipped('q-1', ['mail', 'push']),
    );

    expect(results.flatMap((r) => r.channels.map((c) => c.status))).toEqual([
      'queued',
      'queued',
      'queued',
      'queued',
    ]);
    expect(results[0]!.channels[0]!.jobId).toBeString();

    await until(() => mail.sent.length === 2 && push.sent.length === 2);
    expect(mail.sent.every((s) => s.queued)).toBe(true);
    expect(push.sent.map((s) => s.message)).toContainEqual({ user: 1, title: 'Shipped q-1' });
    expect(new Set(mail.sent.map((s) => s.id))).toEqual(new Set(results.map((r) => r.id)));
    await until(() => events.filter((e) => e.type === 'sent').length === 4);
  });

  test('a failed channel retries on its own: the others are not delivered twice', async () => {
    const mail = testChannel('mail').failNext(
      new NotificationChannelError('mail', 'down for a moment'),
    );
    const push = testChannel('push');
    const { notifications, events } = await setUp([mail, push]);

    await notifications.send(ada, new OrderShipped('q-2', ['mail', 'push']), { queue: true });
    await until(() => mail.sent.length === 1 && push.sent.length === 1);

    expect(mail.calls).toBe(2);
    expect(mail.last?.attempt).toBe(2);
    expect(push.calls).toBe(1);
    expect(events.find((e) => e.type === 'failed')).toMatchObject({
      channel: 'mail',
      willRetry: true,
      attempt: 1,
    });
  });

  test('a jobId with a notifiable that has no id is refused before anything is queued', async () => {
    class Digest extends OrderShipped {
      override queue = { jobId: 'digest-a' };
    }
    const mail = testChannel('mail');
    const { notifications, queue } = await setUp([mail]);

    for (const to of [
      [{ id: 1 }, { id: 2 }, {}],
      [new AnonymousNotifiable({ mail: 'ops@acme.dev' })],
    ])
      await expect(notifications.send(to as never[], new Digest('q-6', ['mail']))).rejects.toThrow(
        'needs every notifiable to have an id',
      );

    expect(await queue.getJobCounts()).toMatchObject({ waiting: 0, active: 0, completed: 0 });
    expect(mail.calls).toBe(0);
  });

  test('a jobId gets the channel and notifiable appended, so every job is added', async () => {
    class Deduped extends OrderShipped {
      override queue = { jobId: 'order-9' };
    }
    const mail = testChannel('mail');
    const push = testChannel('push');
    const { notifications } = await setUp([mail, push]);
    const results = await notifications.send([ada, grace], new Deduped('q-5', ['mail', 'push']));

    expect(results.flatMap((r) => r.channels.map((c) => c.jobId))).toEqual([
      'order%2D9-mail-user-1',
      'order%2D9-push-user-1',
      'order%2D9-mail-user-2',
      'order%2D9-push-user-2',
    ]);
    await until(() => mail.sent.length === 2 && push.sent.length === 2);

    // The same jobId again is the same jobs: BullMQ adds none.
    await notifications.send(ada, new Deduped('q-5', ['mail']));
    await Bun.sleep(100);
    expect(mail.sent).toHaveLength(2);
  });

  test('job ids of recipients whose type and id would run together stay apart', async () => {
    class Deduped extends OrderShipped {
      override queue = { jobId: 'digest' };
    }
    const mail = testChannel('mail');
    const { notifications } = await setUp([mail]);
    const a = { ...ada, notifiableType: 'team_a', id: 7 };
    const b = { ...ada, notifiableType: 'team', id: 'a_7' };
    const results = await notifications.send([a, b] as never[], new Deduped('q-6', ['mail']));

    expect(results.map((r) => r.channels[0]!.jobId)).toEqual([
      'digest-mail-team_a-7',
      'digest-mail-team-a_7',
    ]);
    await until(() => mail.sent.length === 2);
  });

  test('a permanent failure fails the job at once', async () => {
    const mail = testChannel('mail');

    for (let i = 0; i < 3; i++)
      mail.failNext(new NotificationChannelError('mail', 'rejected', { retryable: false }));

    const { notifications, queue, events } = await setUp([mail]);
    const [result] = await notifications.send(ada, new QueuedOrderShipped('q-3', ['mail']));
    const jobId = result!.channels[0]!.jobId!;

    await until(async () => (await queue.getJob(jobId))?.failedReason !== undefined);
    expect(mail.calls).toBe(1);
    expect(events.find((e) => e.type === 'failed')).toMatchObject({ willRetry: false });
  });

  test('the mail channel queues a rendered message and the worker sends it through the Mailer', async () => {
    const outbox = testTransport();
    const { notifications } = await setUp(
      [mailChannel()],
      [MailModule.forRoot({ from: 'Shop <hello@shop.dev>', transport: outbox })],
    );
    const [result] = await notifications.send(ada, new QueuedOrderShipped('q-4', ['mail']));

    await until(() => outbox.sent.length === 1);
    expect(outbox.last).toMatchObject({
      subject: 'Order q-4 shipped',
      to: [{ address: 'ada@example.com' }],
    });
    expect(outbox.last?.idempotencyKey).toBe(`notification-${result!.id}`);
  });
});
