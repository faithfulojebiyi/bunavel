import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { MailModule, Mailer, MailSendError, MailTransportError, testTransport } from 'bunavel/mail';
import {
  AnonymousNotifiable,
  NotificationChannelError,
  NotificationService,
  NotificationsModule,
  mailChannel,
  slackChannel,
  smsChannel,
  twilio,
  webhookChannel,
  type MailNotification,
  type NotificationChannel,
} from 'bunavel/notifications';
import { generateSecret, secretKey, signStandard } from 'bunavel/webhooks';
import { OrderShipped, ada, boot, closeApps, quiet } from './fixtures/notifications';

afterEach(closeApps);

interface Received {
  path: string;
  headers: Headers;
  body: string;
}

/** An in-process HTTP server: records requests and answers from `reply` (default 200 `ok`). */
const received: Received[] = [];
let reply: (req: Request) => Response = () => new Response('ok');
let server: ReturnType<typeof Bun.serve>;
let base = '';
/** The local test server is http on loopback: the destination policy's opt-out. */
const local = { allowHttp: true, allowPrivateNetworks: true };

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    async fetch(req) {
      received.push({
        path: new URL(req.url).pathname,
        headers: req.headers,
        body: await req.text(),
      });

      return reply(req);
    },
  });
  base = `http://127.0.0.1:${server.port}`;
});
afterAll(() => server.stop(true));
afterEach(() => {
  received.length = 0;
  reply = () => new Response('ok');
});

async function send(channels: NotificationChannel[], notification: OrderShipped, to: object = ada) {
  const app = await boot([NotificationsModule.forRoot({ channels, logger: quiet })]);
  const [result] = await app.get(NotificationService).send(to, notification);

  return result!;
}

describe('mail', () => {
  test("sends toMail() through MailModule's Mailer, to the notifiable's email", async () => {
    const outbox = testTransport();
    const app = await boot([
      MailModule.forRoot({ from: 'Shop <hello@shop.dev>', transport: outbox }),
      NotificationsModule.forRoot({ channels: [mailChannel()], logger: quiet }),
    ]);
    const [result] = await app
      .get(NotificationService)
      .send(ada, new OrderShipped('m-1', ['mail']));

    expect(result!.channels[0]!.status).toBe('sent');
    expect(outbox.last?.to).toEqual([{ address: 'ada@example.com' }]);
    expect(outbox.last?.subject).toBe('Order m-1 shipped');
    // One idempotency key per notification, so a queued retry isn't delivered twice.
    expect(outbox.last?.idempotencyKey).toBe(`notification-${result!.id}`);
  });

  test('no recipient fails the channel without retries; a Mailer can be given directly', async () => {
    const outbox = testTransport();
    const mailer = new Mailer({ from: 'a@b.dev', transport: outbox });
    const result = await send(
      [mailChannel({ mailer })],
      new OrderShipped('m-2', ['mail']),
      new AnonymousNotifiable(),
    );
    const error = result.channels[0]!.error as NotificationChannelError;

    expect(error.message).toContain('no recipient');
    expect(error.retryable).toBe(false);
    expect(outbox.sent).toHaveLength(0);
  });

  test('without MailModule or a mailer, the boot fails naming the fix', async () => {
    await expect(
      boot([NotificationsModule.forRoot({ channels: [mailChannel()], logger: quiet })]),
    ).rejects.toThrow('the mail channel needs a Mailer');
  });

  test('serialize() renders a plain message for a job; retryable() follows MailSendError', async () => {
    const channel = mailChannel({
      mailer: new Mailer({ from: 'a@b.dev', transport: testTransport() }),
    });
    const message: MailNotification & { to: string } = {
      to: 'ada@example.com',
      subject: 'Hi',
      text: 'Hello',
      attachments: [{ filename: 'a.txt', content: 'hey' }],
    };
    const plain = await channel.serialize(message);

    expect(JSON.parse(JSON.stringify(plain))).toMatchObject({
      to: [{ address: 'ada@example.com' }],
      attachments: [
        { filename: 'a.txt', content: Buffer.from('hey').toString('base64'), encoding: 'base64' },
      ],
    });
    expect(channel.deserialize(JSON.parse(JSON.stringify(plain)))).toMatchObject({ subject: 'Hi' });

    const permanent = new MailSendError([
      new MailTransportError('t', 'HTTP 422', { retryable: false }),
    ]);
    const transient = new MailSendError([
      new MailTransportError('t', 'HTTP 503', { retryable: true }),
    ]);

    expect(channel.retryable(permanent)).toBe(false);
    expect(channel.retryable(transient)).toBe(true);
  });
});

describe('slack', () => {
  test("posts text, blocks and thread_ts to the notifiable's route, else the channel's URL", async () => {
    const routed = new AnonymousNotifiable({ slack: `${base}/hooks/team` });
    const result = await send(
      [slackChannel({ webhookUrl: `${base}/hooks/default`, ...local })],
      new OrderShipped('s-1', ['slack']),
      routed,
    );

    expect(result.channels[0]).toMatchObject({ status: 'sent', response: 'ok' });
    expect(received[0]!.path).toBe('/hooks/team');
    expect(received[0]!.headers.get('content-type')).toBe('application/json');
    expect(JSON.parse(received[0]!.body)).toEqual({
      text: 'Shipped s-1',
      blocks: [{ type: 'section', text: { type: 'mrkdwn', text: '*Shipped*' } }],
    });

    await send(
      [slackChannel({ webhookUrl: `${base}/hooks/default`, ...local })],
      new OrderShipped('s-2', ['slack']),
    );
    expect(received[1]!.path).toBe('/hooks/default');
  });

  test("Slack's error string becomes the code; 4xx is permanent, 429 and 5xx retryable", async () => {
    reply = () => new Response('invalid_payload', { status: 400 });
    let result = await send(
      [slackChannel({ webhookUrl: `${base}/x`, ...local })],
      new OrderShipped('s-3', ['slack']),
    );
    let error = result.channels[0]!.error as NotificationChannelError;

    expect(error.message).toBe('slack: HTTP 400 invalid_payload');
    expect([error.status, error.code, error.retryable]).toEqual([400, 'invalid_payload', false]);

    reply = () => new Response('rate_limited', { status: 429 });
    result = await send(
      [slackChannel({ webhookUrl: `${base}/x`, ...local })],
      new OrderShipped('s-4', ['slack']),
    );
    error = result.channels[0]!.error as NotificationChannelError;
    expect(error.retryable).toBe(true);
  });

  test('no URL anywhere, or a redirect, fails the channel', async () => {
    let result = await send([slackChannel()], new OrderShipped('s-5', ['slack']));

    expect((result.channels[0]!.error as Error).message).toContain('no webhook URL');

    reply = () =>
      new Response(null, { status: 302, headers: { location: 'http://elsewhere.test/' } });
    result = await send(
      [slackChannel({ webhookUrl: `${base}/x`, ...local })],
      new OrderShipped('s-6', ['slack']),
    );
    expect((result.channels[0]!.error as NotificationChannelError).status).toBe(302);
    expect(received).toHaveLength(1);
  });
});

describe('webhook', () => {
  test('posts { id, type, timestamp, data } as JSON', async () => {
    const result = await send(
      [webhookChannel({ ...local, url: `${base}/hook`, headers: { 'x-app': 'shop' } })],
      new OrderShipped('w-1', ['webhook']),
    );
    const body = JSON.parse(received[0]!.body) as Record<string, unknown>;

    expect(result.channels[0]!.status).toBe('sent');
    expect(body).toMatchObject({ id: result.id, type: 'order.shipped', data: { orderId: 'w-1' } });
    expect(typeof body.timestamp).toBe('string');
    expect(received[0]!.headers.get('x-app')).toBe('shop');
    expect(received[0]!.headers.get('webhook-signature')).toBeNull();
  });

  test('signs the Standard Webhooks way when given a secret', async () => {
    const secret = generateSecret();
    const result = await send(
      [webhookChannel({ ...local, url: `${base}/hook`, secret })],
      new OrderShipped('w-2', ['webhook']),
    );
    const { headers, body } = received[0]!;
    const ts = Number(headers.get('webhook-timestamp'));

    expect(headers.get('webhook-id')).toBe(result.id);
    expect(Math.abs(ts - Date.now() / 1000)).toBeLessThan(5);
    expect(headers.get('webhook-signature')).toBe(
      signStandard([secretKey(secret)], result.id, ts, body),
    );
  });

  test('a secret function picks per URL; a bad secret fails without sending', async () => {
    const result = await send(
      [webhookChannel({ ...local, url: `${base}/hook`, secret: () => 'not base64!' })],
      new OrderShipped('w-3', ['webhook']),
    );

    expect((result.channels[0]!.error as NotificationChannelError).message).toContain("can't sign");
    expect(received).toHaveLength(0);
  });
});

describe('sms (twilio)', () => {
  const provider = () =>
    twilio({ accountSid: 'AC123', authToken: 'secret', from: '+15550009999', baseUrl: base });

  test("posts a form with Basic auth to the account's Messages.json, to the notifiable's phone", async () => {
    reply = () => Response.json({ sid: 'SM1', status: 'queued' }, { status: 201 });
    const result = await send(
      [smsChannel({ provider: provider() })],
      new OrderShipped('t-1', ['sms']),
    );
    const { path, headers, body } = received[0]!;
    const form = new URLSearchParams(body);

    expect(result.channels[0]).toMatchObject({ status: 'sent', response: { id: 'SM1' } });
    expect(path).toBe('/2010-04-01/Accounts/AC123/Messages.json');
    expect(headers.get('authorization')).toBe(`Basic ${btoa('AC123:secret')}`);
    expect(headers.get('content-type')).toBe('application/x-www-form-urlencoded');
    expect([form.get('To'), form.get('From'), form.get('Body')]).toEqual([
      '+15550000001',
      '+15550009999',
      'Order t-1 shipped',
    ]);
  });

  test("Twilio's error code and message end up in the error", async () => {
    reply = () =>
      Response.json(
        { code: 21211, message: "The 'To' number is not valid.", status: 400 },
        { status: 400 },
      );
    const result = await send(
      [smsChannel({ provider: provider() })],
      new OrderShipped('t-2', ['sms']),
    );
    const error = result.channels[0]!.error as NotificationChannelError;

    expect(error.message).toBe("sms: HTTP 400 21211: The 'To' number is not valid.");
    expect([error.code, error.retryable]).toEqual(['21211', false]);
  });

  test('a custom provider is an object with a name and send()', async () => {
    const sent: unknown[] = [];
    const result = await send(
      [smsChannel({ provider: { name: 'acme', send: async (m) => (sent.push(m), { id: 'x' }) } })],
      new OrderShipped('t-3', ['sms']),
    );

    expect(result.channels[0]!.status).toBe('sent');
    expect(sent).toEqual([{ to: '+15550000001', body: 'Order t-3 shipped' }]);
    expect(() => smsChannel({} as never)).toThrow('provider is required');
    expect(() => twilio({ accountSid: '', authToken: 'x' })).toThrow('accountSid');
  });
});
