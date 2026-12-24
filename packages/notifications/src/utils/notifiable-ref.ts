import { NotificationChannelError } from '../errors/notification-channel.error';
import type { NotifiableRef } from '../interfaces/notifiable-ref.interface';
import type { Notification } from '../notification';
import { DEFAULT_NOTIFIABLE_TYPE, MAX_NAME_LENGTH } from '../notifications.constants';
import type { Notifiable } from '../notifications.types';
import { routeFor } from './route-for';
import { stringProperty } from './string-property';

/**
 * Whose rows the database channel writes and reads: the notifiable's database route
 * (`{ type, id }`, or an id), else its `notifiableType` (default `'default'`) and `id`.
 */
export function notifiableRef(notifiable: Notifiable, notification?: Notification): NotifiableRef {
  const route = routeFor(notifiable, 'database', notification);
  let type = stringProperty(notifiable, 'notifiableType') ?? DEFAULT_NOTIFIABLE_TYPE;
  let id: string | undefined;

  if (typeof route === 'object' && route !== null) {
    type = stringProperty(route, 'type') ?? type;
    id = stringProperty(route, 'id');
  } else if (typeof route === 'string' || typeof route === 'number') {
    id = stringProperty({ id: route }, 'id');
  } else {
    id = stringProperty(notifiable, 'id');
  }

  if (id === undefined)
    throw new NotificationChannelError(
      'database',
      "the notifiable has no id: give it an id, or a routeNotificationFor('database') returning { type, id }",
      { retryable: false },
    );

  if (id.length > MAX_NAME_LENGTH || type.length > MAX_NAME_LENGTH)
    throw new NotificationChannelError(
      'database',
      `notifiable type and id are at most ${MAX_NAME_LENGTH} characters`,
      {
        retryable: false,
      },
    );

  return { type, id };
}
