// Shared by the notifications tests: an app booter, quiet logger, users and notifications.
import { Bunavel, Module, type Application, type ModuleImport } from 'bunavel';
import {
  Notification,
  type NotificationsLogger,
  type SlackMessage,
  type SmsMessage,
  type WebhookMessage,
} from 'bunavel/notifications';

export const quiet: NotificationsLogger = { debug() {}, warn() {}, error() {} };

const apps: Application[] = [];

export async function boot(imports: ModuleImport[]): Promise<Application> {
  @Module({ imports })
  class App {}
  const app = await Bunavel.create(App);

  apps.push(app);
  await app.init();

  return app;
}

export async function closeApps(): Promise<void> {
  while (apps.length) await apps.pop()!.close();
}

export class User {
  readonly notifiableType = 'user';

  constructor(
    readonly id: number,
    readonly email: string,
    readonly phone?: string,
    readonly slackWebhookUrl?: string,
  ) {}

  routeNotificationFor(channel: string): unknown {
    return channel === 'slack' ? this.slackWebhookUrl : undefined;
  }
}

export const ada = new User(1, 'ada@example.com', '+15550000001');
export const grace = new User(2, 'grace@example.com', '+15550000002');

/** Goes over whichever channels it's given; renders each from the order id. */
export class OrderShipped extends Notification<User> {
  override type = 'order.shipped';

  constructor(
    readonly orderId: string,
    private readonly channels: readonly string[] = ['mail', 'database'],
  ) {
    super();
  }

  via(): readonly string[] {
    return this.channels;
  }

  toMail() {
    return {
      subject: `Order ${this.orderId} shipped`,
      text: `Order ${this.orderId} is on its way.`,
    };
  }

  toDatabase() {
    return { orderId: this.orderId, total: 42 };
  }

  toSlack(): SlackMessage {
    return {
      text: `Shipped ${this.orderId}`,
      blocks: [{ type: 'section', text: { type: 'mrkdwn', text: '*Shipped*' } }],
    };
  }

  toWebhook(): WebhookMessage {
    return { data: { orderId: this.orderId } };
  }

  toSms(): SmsMessage | string {
    return `Order ${this.orderId} shipped`;
  }

  toPush(user: User) {
    return { user: user.id, title: `Shipped ${this.orderId}` };
  }
}

/** The same, queued. */
export class QueuedOrderShipped extends OrderShipped {
  override queue = true;
}
