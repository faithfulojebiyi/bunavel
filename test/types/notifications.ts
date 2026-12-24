// Typechecked by tsconfig.types.json: what notifications and channels accept and refuse.
import {
  Notification,
  NotificationService,
  NotificationsModule,
  databaseChannel,
  mailChannel,
  slackChannel,
  smsChannel,
  twilio,
  type NotificationChannel,
  type NotificationEvent,
} from 'bunavel/notifications';

class User {
  constructor(
    readonly id: number,
    readonly email: string,
  ) {}
}

class Team {
  constructor(readonly slug: string) {}
}

class Welcome extends Notification<User> {
  via(user: User) {
    return user.email ? ['mail', 'database'] : ['sms'];
  }

  toMail(user: User) {
    // `to` may be left out: the notifiable's email fills it.
    return { subject: `Welcome, ${user.id}`, text: 'Hi' };
  }

  toDatabase() {
    return { kind: 'welcome', tags: ['new'], seen: false, n: 1, nested: { ok: null } };
  }

  toSms() {
    return 'Welcome!';
  }
}

class BadMail extends Notification<User> {
  via() {
    return ['mail'];
  }

  // @ts-expect-error a mail message needs a subject
  toMail() {
    return { text: 'no subject' };
  }
}

class BadDatabase extends Notification<User> {
  via() {
    return ['database'];
  }

  // @ts-expect-error database data is JSON: no functions
  toDatabase() {
    return { fn: () => 1 };
  }
}

class BadSlack extends Notification<User> {
  via() {
    return ['slack'];
  }

  // @ts-expect-error a Slack message needs text
  toSlack() {
    return { blocks: [] };
  }
}

declare const notifications: NotificationService;
declare const user: User;
declare const team: Team;

// One notifiable or several; the notification's notifiable type must fit.
void notifications.send(user, new Welcome());
void notifications.send([user, user], new Welcome(), { queue: true, throwOnFailure: true });
// @ts-expect-error a Team isn't a User
void notifications.send(team, new Welcome());

const results: Promise<
  Array<{ ok: boolean; channels: readonly { status: 'sent' | 'queued' | 'skipped' | 'failed' }[] }>
> = notifications.send(user, new Welcome());

void results;

// Custom channels: a name and a typed send().
const push: NotificationChannel<{ title: string }> = {
  name: 'push',
  async send(message, context) {
    const title: string = message.title;
    const signal: AbortSignal = context.signal;

    void title;
    void signal;
  },
};

NotificationsModule.forRoot({
  channels: [
    mailChannel(),
    databaseChannel({ table: 'notifications' }),
    slackChannel({ webhookUrl: 'https://hooks.slack.com/services/x' }),
    smsChannel({ provider: twilio({ accountSid: 'AC1', authToken: 't', from: '+1555' }) }),
    push,
  ],
  onEvent(event: NotificationEvent) {
    if (event.type === 'failed') {
      const willRetry: boolean = event.willRetry;

      void willRetry;
    }
  },
});

// @ts-expect-error channels are required
NotificationsModule.forRoot({});

// @ts-expect-error twilio needs an auth token
twilio({ accountSid: 'AC1' });

void BadMail;
void BadDatabase;
void BadSlack;
