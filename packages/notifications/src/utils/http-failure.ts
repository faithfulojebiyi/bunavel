import { NotificationChannelError } from '../errors/notification-channel.error';

/**
 * A provider's non-2xx answer as a NotificationChannelError. 408, 425, 429 and 5xx are worth
 * another attempt, anything else (a 4xx, a redirect) is not. Any 5xx, a 503 too, may come from a
 * gateway after the provider accepted the request, so its delivery is unknown.
 */
export function httpFailure(
  channel: string,
  status: number,
  statusText: string,
  body: unknown,
  details: { code?: string; message?: string } = {},
): NotificationChannelError {
  const retryable = [408, 425, 429].includes(status) || status >= 500;
  const what = details.message ?? (typeof body === 'string' ? body : statusText);

  return new NotificationChannelError(
    channel,
    `HTTP ${status}${details.code ? ` ${details.code}` : ''}${what ? `: ${what}` : ''}`,
    {
      status,
      code: details.code,
      retryable,
      delivery: status >= 500 ? 'unknown' : 'not_sent',
      response: body,
    },
  );
}
