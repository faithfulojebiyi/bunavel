import {
  InvalidWebhookEndpointError,
  WebhookDestinationBlockedError,
} from '@bunavel/webhooks/security';
import { errorMessage } from './error-message';

/**
 * The destination policy's refusal in one wording, whether the URL was refused when rendered or
 * its host resolved to a blocked address at send time: `URL refused: <why>`.
 */
export function refusedUrlMessage(
  error: InvalidWebhookEndpointError | WebhookDestinationBlockedError,
): string {
  if (error instanceof WebhookDestinationBlockedError)
    return `URL refused: ${error.reason}${error.address ? ` (${error.address})` : ''}`;

  return errorMessage(error).replace(/^webhook endpoint URL refused: /, 'URL refused: ');
}
