import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { SQL } from 'bun';
import {
  NotificationChannelError,
  NotificationService,
  NotificationsModule,
  databaseChannel,
  slackChannel,
  smsChannel,
  testChannel,
  twilio,
  webhookChannel,
  type DatabaseChannel,
  type NotificationChannel,
} from 'bunavel/notifications';
import { OrderShipped, ada, boot, closeApps, quiet } from './fixtures/notifications';

afterEach(closeApps);

const received: Array<{ headers: Headers; body: string }> = [];
let reply: () => Response | Promise<Response> = () => new Response('ok');
let server: ReturnType<typeof Bun.serve>;
let base = '';
const local = { allowHttp: true, allowPrivateNetworks: true };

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

describe('destinations (SSRF)', () => {
  test('https only by default; loopback, private and localhost addresses are refused', async () => {
    expect((await failure(webhookChannel({ url: `${base}/hook` }))).message).toContain(
      'it must be https',
    );
    expect(
      (await failure(webhookChannel({ url: `${base}/hook`, allowHttp: true }))).message,
    ).toContain('its address is blocked (private-network)');
    expect((await failure(webhookChannel({ url: 'https://10.0.0.7/hook' }))).message).toContain(
      'private-network',
    );
    expect(
      (await failure(webhookChannel({ url: `http://localhost:${server.port}/`, allowHttp: true })))
        .message,
    ).toContain('its host is localhost');
    expect((await failure(slackChannel({ webhookUrl: `${base}/x` }))).message).toContain(
      'it must be https',
    );
    expect(received).toHaveLength(0);
  });

  test('cloud metadata stays blocked even with the opt-out', async () => {
    const error = await failure(
      webhookChannel({ ...local, url: 'http://169.254.169.254/latest/meta-data' }),
    );

    expect(error.message).toContain('metadata-or-reserved');
    expect(error.retryable).toBe(false);
  });

  test('a hostname is resolved and checked at send time, so DNS pointing inside is refused', async () => {
    const lookup = async () => [{ address: '127.0.0.1' }];
    const error = await failure(webhookChannel({ url: 'https://hooks.partner.test/x', lookup }));

    expect(error.message).toContain('resolves to a blocked address (private-network)');
    expect(error.retryable).toBe(false);
    expect(received).toHaveLength(0);
  });

  test('the opt-out reaches a trusted internal endpoint', async () => {
    const notifications = await setUp([webhookChannel({ ...local, url: `${base}/hook` })]);
    const [result] = await notifications.send(ada, new OrderShipped('x', ['webhook']));

    expect(result!.channels[0]!.status).toBe('sent');
    expect(received).toHaveLength(1);
  });
});

describe('what a queued job holds', () => {
  test("the webhook channel's own headers and secret are added at send time, never stored", async () => {
    const channel = webhookChannel({
      ...local,
      url: `${base}/hook`,
      headers: { authorization: 'Bearer s3cret' },
    });
    const context = { id: 'n-1', type: 't', signal: new AbortController().signal };
    const message = await channel.build(new OrderShipped('h-1', ['webhook']), ada, context);

    expect(JSON.stringify(message)).not.toContain('s3cret');
    await channel.send(channel.deserialize(JSON.parse(JSON.stringify(message))), {
      ...context,
      attempt: 1,
      queued: true,
    });
    expect(received[0]!.headers.get('authorization')).toBe('Bearer s3cret');
  });

  test("a database row's created_at is when it was sent, not when a worker inserted it", async () => {
    const sql = new SQL(':memory:');
    const channel = databaseChannel({ sql }).bind(() => undefined) as DatabaseChannel;
    const context = { id: Bun.randomUUIDv7(), type: 't', signal: new AbortController().signal };
    const message = (await channel.build(new OrderShipped('c-1'), ada, context))!;

    await Bun.sleep(30);
    await channel.send(channel.deserialize(JSON.parse(JSON.stringify(message))));
    const [row] = await channel.store!.list({ type: 'user', id: '1' });

    expect(row!.createdAt.getTime()).toBe(message.createdAt);
    await sql.close();
  });
});

describe('retries after an unknown outcome', () => {
  const job = (channel: string) => ({
    data: { v: 1 as const, id: 'n-1', type: 't', channel, message: null },
    attemptsMade: 0,
    opts: { attempts: 5 },
  });

  test('a timed-out SMS or Slack attempt is not retried; a webhook (deduplicated by webhook-id) is', async () => {
    reply = () => new Promise(() => {});
    const hang = { name: 'hang', send: () => new Promise<never>(() => {}) };
    const notifications = await setUp(
      [
        smsChannel({ provider: hang }),
        slackChannel({ ...local, webhookUrl: `${base}/x` }),
        webhookChannel({ ...local, url: `${base}/hook` }),
      ],
      { timeout: 50 },
    );
    const sms = { to: '+1555', body: 'hi' };
    const slack = { text: 'hi', webhookUrl: `${base}/x` };
    const hook = { url: `${base}/hook`, body: '{}', headers: {} };

    for (const [channel, message, retry] of [
      ['sms', sms, false],
      ['slack', slack, false],
      ['webhook', hook, true],
    ] as const) {
      const error = await notifications
        .deliverJob({ ...job(channel), data: { ...job(channel).data, message } })
        .catch((e: unknown) => e);

      expect([channel, notifications.retryable(channel, error)]).toEqual([channel, retry]);
    }
  });

  test('a 5xx, a 503 too, is an unknown outcome; a 429 surely not sent', async () => {
    const provider = () => twilio({ accountSid: 'AC1', authToken: 't', from: '+1', baseUrl: base });
    const notifications = await setUp([smsChannel({ provider: provider() })]);

    const deliver = async (status: number): Promise<NotificationChannelError> => {
      reply = () => Response.json({ code: 1, message: 'oops' }, { status });

      return notifications
        .deliverJob({
          ...job('sms'),
          data: { ...job('sms').data, message: { to: '+1555', body: 'hi' } },
        })
        .then(
          () => {
            throw new Error('expected a failure');
          },
          (e: unknown) => e as NotificationChannelError,
        );
    };

    const unknown = await deliver(500);
    const unavailable = await deliver(503);
    const limited = await deliver(429);

    expect([unknown.delivery, notifications.retryable('sms', unknown)]).toEqual(['unknown', false]);
    expect([unavailable.delivery, notifications.retryable('sms', unavailable)]).toEqual([
      'unknown',
      false,
    ]);
    expect([limited.delivery, notifications.retryable('sms', limited)]).toEqual(['not_sent', true]);
  });

  test('a custom channel retries an unknown outcome only when idempotent', async () => {
    const plain = testChannel('push');
    const deduped = testChannel('inbox');

    deduped.idempotent = true;
    const notifications = await setUp([plain, deduped]);
    const timeout = new DOMException('timed out', 'TimeoutError');

    expect(notifications.retryable('push', timeout)).toBe(false);
    expect(notifications.retryable('inbox', timeout)).toBe(true);
    expect(notifications.retryable('push', new NotificationChannelError('push', 'busy'))).toBe(
      true,
    );
  });
});
