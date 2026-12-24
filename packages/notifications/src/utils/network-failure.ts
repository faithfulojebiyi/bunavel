import {
  InvalidWebhookEndpointError,
  WebhookDestinationBlockedError,
} from '@bunavel/webhooks/security';
import { NotificationChannelError } from '../errors/notification-channel.error';
import { errorMessage } from './error-message';
import { refusedUrlMessage } from './refused-url-message';

/** Failures that happen before a request goes out: nothing can have been delivered. */
const NOT_SENT = new Set([
  'ConnectionRefused',
  'ECONNREFUSED',
  'FailedToOpenSocket',
  'ENOTFOUND',
  'EAI_AGAIN',
  'UnableToConnect',
]);

/**
 * TLS handshake failures (an untrusted, expired or mismatched certificate): the connection never
 * carried the request.
 */
const TLS = /CERT|^ERR_TLS|^ERR_SSL|^UNABLE_TO_|^HOSTNAME_MISMATCH|^TLS/;

/**
 * A request that got no answer as a NotificationChannelError. A blocked destination is refused
 * for good. A refused connection, a failed DNS lookup or a failed TLS handshake surely wasn't
 * delivered; anything else (a timeout, an abort, a dropped connection) may have been, so its
 * delivery is unknown.
 */
export function networkFailure(channel: string, error: unknown): NotificationChannelError {
  if (error instanceof NotificationChannelError) return error;

  if (
    error instanceof WebhookDestinationBlockedError ||
    error instanceof InvalidWebhookEndpointError
  )
    return new NotificationChannelError(channel, refusedUrlMessage(error), {
      retryable: false,
      cause: error,
    });

  const code = String((error as { code?: unknown } | null)?.code ?? '');
  const sent = !(NOT_SENT.has(code) || code.startsWith('DNS') || TLS.test(code));

  return new NotificationChannelError(channel, `request failed: ${errorMessage(error)}`, {
    delivery: sent ? 'unknown' : 'not_sent',
    cause: error,
  });
}
