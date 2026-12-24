import { DEFAULT_NOTIFIABLE_TYPE } from '../notifications.constants';
import type { Notifiable } from '../notifications.types';
import { jobIdPart } from './job-id-part';
import { stringProperty } from './string-property';

/**
 * A notifiable's part of a queued job's id: `<notifiableType>-<id>` (type `'default'` when it
 * names none), each part encoded by jobIdPart(), or undefined when it has no `id`.
 */
export function notifiableKey(notifiable: Notifiable): string | undefined {
  const id = stringProperty(notifiable, 'id');

  if (id === undefined) return undefined;

  const type = stringProperty(notifiable, 'notifiableType') ?? DEFAULT_NOTIFIABLE_TYPE;

  return `${jobIdPart(type)}-${jobIdPart(id)}`;
}
