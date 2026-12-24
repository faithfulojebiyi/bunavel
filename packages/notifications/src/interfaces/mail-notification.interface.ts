import type { MailMessage, Recipients } from '@bunavel/mail';

/** A `MailMessage` whose `to` may be left out: the notifiable's mail route or `email` fills it. */
export interface MailNotification extends Omit<MailMessage, 'to'> {
  to?: Recipients;
}
