# @bunavel/notifications

> An internal part of [`bunavel`](../bunavel/README.md), not published on its own: install `bunavel` and import this module from the `bunavel` entry named below.

Notifications for bunavel: one notification class sent over mail, in-app database rows, Slack,
webhooks, SMS (Twilio) or your own channels, with per-channel failure isolation, events and queued
delivery.

## Install

```sh
bun add bunavel
# only for queued notifications
bun add bullmq ioredis
```

`bunavel` re-exports it as `bunavel/notifications`.

## Example

```ts
import { Injectable, Module, inject } from 'bunavel';
import { MailModule, resend } from 'bunavel/mail';
import {
  Notification,
  NotificationService,
  NotificationsModule,
  databaseChannel,
  mailChannel,
} from 'bunavel/notifications';

class OrderShipped extends Notification<User> {
  constructor(private readonly order: Order) {
    super();
  }

  via() {
    return ['mail', 'database'];
  }

  toMail() {
    return { subject: 'Your order shipped', text: `Order ${this.order.id} is on its way.` };
  }

  toDatabase() {
    return { orderId: this.order.id };
  }
}

@Injectable()
export class OrdersService {
  private readonly notifications = inject(NotificationService);

  async ship(user: User, order: Order) {
    await this.notifications.send(user, new OrderShipped(order));
  }
}

@Module({
  imports: [
    MailModule.forRoot({ from: 'Shop <hello@shop.dev>', transport: resend({ apiKey }) }),
    NotificationsModule.forRoot({ channels: [mailChannel(), databaseChannel()] }),
  ],
  providers: [OrdersService],
})
export class AppModule {}
```

## Documentation

- [/docs/application/notifications](https://github.com/faithfulojebiyi/bunavel/blob/main/docs/content/docs/application/notifications.mdx)

## License

MIT
