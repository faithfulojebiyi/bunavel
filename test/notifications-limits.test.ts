import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { SQL } from 'bun';
import { Mailer, testTransport } from 'bunavel/mail';
import {
  NotificationChannelError,
  NotificationNotStartedError,
  NotificationService,
  NotificationsModule,
  databaseChannel,
  mailChannel,
  smsChannel,
  testChannel,
  twilio,
  type NotificationChannel,
} from 'bunavel/notifications';
import { OrderShipped, ada, boot, closeApps, quiet } from './fixtures/notifications';

afterEach(closeApps);

const received: Array<{ headers: Headers; body: string }> = [];
let reply: () => Response | Promise<Response> = () => new Response('ok');
let server: ReturnType<typeof Bun.serve>;
let base = '';

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    async fetch(req) {
      received.push({ headers: req.headers, body: await req.text() });

      return reply();
    },
  });
  base = `http://127.0.0.1:${server.port}`;
});
afterAll(() => server.stop(true));
afterEach(() => {
  received.length = 0;
  reply = () => new Response('ok');
});

async function setUp(
  channels: NotificationChannel[],
  extra: { timeout?: number; concurrency?: number } = {},
) {
  const app = await boot([NotificationsModule.forRoot({ channels, logger: quiet, ...extra })]);

  return app.get(NotificationService);
}

async function failure(
  channel: NotificationChannel,
  notification = new OrderShipped('x', [channel.name]),
) {
  const [result] = await (await setUp([channel])).send(ada, notification);

  return result!.channels[0]!.error as NotificationChannelError;
}

describe('limits', () => {
  test('a render or via() that never settles is cut off at the timeout', async () => {
    class Stuck extends OrderShipped {
      override toMail(): never {
        return new Promise<never>(() => {}) as never;
      }
    }
    class StuckVia extends OrderShipped {
      override via(): never {
        return new Promise<never>(() => {}) as never;
      }
    }
    const mail = testChannel('mail');
    const push = testChannel('push');
    const notifications = await setUp([mail, push], { timeout: 50 });
    const [result] = await notifications.send(ada, new Stuck('t-1', ['mail', 'push']));

    expect((result!.channels[0]!.error as Error).name).toBe('TimeoutError');
    expect(result!.channels[1]!.status).toBe('sent');
    await expect(notifications.send(ada, new StuckVia('t-2'))).rejects.toThrow('timed out');
  });

  test('a render that finishes after the timeout is never sent', async () => {
    class SlowRender extends OrderShipped {
      override toMail(): never {
        return Bun.sleep(100).then(() => super.toMail()) as never;
      }
    }
    let calls = 0;
    // Ignores its signal, as the database channel does: only the service can stop the send.
    const mail: NotificationChannel = {
      name: 'mail',
      async send() {
        calls++;
      },
    };
    const notifications = await setUp([mail], { timeout: 50 });
    const [result] = await notifications.send(ada, new SlowRender('r-1', ['mail']));

    await Bun.sleep(100);
    expect((result!.channels[0]!.error as Error).name).toBe('TimeoutError');
    expect(calls).toBe(0);
  });

  test('after an abort, attempts still waiting for a slot never start', async () => {
    let calls = 0;
    // Ignores its signal: once started, it delivers whatever happens.
    const stubborn: NotificationChannel = {
      name: 'push',
      async send() {
        calls++;
        await Bun.sleep(50);
      },
    };
    const notifications = await setUp([stubborn], { concurrency: 1 });
    const users = Array.from({ length: 5 }, (_, i) => ({ ...ada, id: i }));
    const controller = new AbortController();

    setTimeout(() => controller.abort(), 60);
    const results = await notifications.send(users as never[], new OrderShipped('a-1', ['push']), {
      signal: controller.signal,
    });

    await Bun.sleep(150);
    expect(results.map((r) => r.channels[0]!.status)).toEqual([
      'sent',
      'failed',
      'failed',
      'failed',
      'failed',
    ]);
    // Only the first and the one in flight at the abort ever ran.
    expect(calls).toBe(2);
    expect(results.slice(2).map((r) => (r.channels[0]!.error as Error).name)).toEqual([
      'NotificationNotStartedError',
      'NotificationNotStartedError',
      'NotificationNotStartedError',
    ]);
    expect((results[2]!.channels[0]!.error as NotificationNotStartedError).delivery).toBe(
      'not_sent',
    );
  });

  test('concurrency caps the channel attempts one send runs at once', async () => {
    let active = 0;
    let peak = 0;
    const slow: NotificationChannel = {
      name: 'push',
      async send() {
        peak = Math.max(peak, ++active);
        await Bun.sleep(5);
        active--;
      },
    };
    const notifications = await setUp([slow], { concurrency: 3 });
    const users = Array.from({ length: 20 }, (_, i) => ({ ...ada, id: i }));
    const results = await notifications.send(users as never[], new OrderShipped('l-1', ['push']));

    expect(results.every((r) => r.ok)).toBe(true);
    expect(peak).toBe(3);
  });

  test('channel names that would reach inherited methods are refused', () => {
    for (const [name, why] of [
      ['string', 'every object has'],
      ['locale-string', 'every object has'],
      ['constructor', 'every object has'],
      ['channel', 'toChannel(), the fallback'],
      ['--', 'needs a letter or digit'],
    ])
      expect(() => NotificationsModule.forRoot({ channels: [testChannel(name)] })).toThrow(why!);
  });

  test('a type longer than the database column fails that channel without retries', async () => {
    class Long extends OrderShipped {
      override type = 'x'.repeat(192);
    }
    const sql = new SQL(':memory:');
    const error = await failure(databaseChannel({ sql }), new Long('y', ['database']));

    expect(error.message).toContain('at most 191');
    expect(error.retryable).toBe(false);
    await sql.close();
  });

  test('twilio() takes one default sender; a provider answer is read up to 4096 bytes', async () => {
    expect(() =>
      twilio({ accountSid: 'AC1', authToken: 't', from: '+1', messagingServiceSid: 'MG1' }),
    ).toThrow('not both');

    reply = () => new Response('e'.repeat(100_000), { status: 400 });
    const error = await failure(
      smsChannel({
        provider: twilio({
          accountSid: 'AC1',
          authToken: 't',
          messagingServiceSid: 'MG1',
          baseUrl: base,
        }),
      }),
    );

    expect(new URLSearchParams(received[0]!.body).get('MessagingServiceSid')).toBe('MG1');
    expect((error.response as string).length).toBe(4096);
  });
});

describe('queued mail', () => {
  test('queued attachments are capped; a timeout retries only on idempotent transports', async () => {
    const message = {
      to: 'ada@example.com',
      subject: 'Hi',
      text: 'Hello',
      attachments: [{ filename: 'a.txt', content: 'hey' }],
    };
    const small = mailChannel({
      mailer: new Mailer({ from: 'a@b.dev', transport: testTransport() }),
      maxAttachmentBytes: 2,
    });

    await expect(small.serialize(message)).rejects.toThrow('over the 2-byte limit');

    const timeout = new DOMException('timed out', 'TimeoutError');
    const resendLike = mailChannel({
      mailer: new Mailer({ from: 'a@b.dev', transport: testTransport() }),
    });
    const postmarkLike = mailChannel({
      mailer: new Mailer({ from: 'a@b.dev', transport: testTransport({ idempotent: false }) }),
    });

    expect([resendLike.idempotent, resendLike.retryable(timeout)]).toEqual([true, true]);
    expect([postmarkLike.idempotent, postmarkLike.retryable(timeout)]).toEqual([false, false]);
  });
});
