import type { WebhookLookup } from '@bunavel/webhooks/security';

/**
 * Where the Slack and webhook channels may POST. By default only https URLs whose host resolves
 * to public addresses: never loopback, private, link-local or cloud metadata addresses. The
 * addresses are checked again at every send and the request goes to the checked IP, so DNS that
 * changes in between can't redirect it. Metadata addresses stay blocked whatever these say.
 */
export interface DestinationPolicyOptions {
  /** Allow `http://` URLs. Default false. */
  allowHttp?: boolean;
  /**
   * Allow loopback, private, link-local and unique-local addresses: for trusted internal
   * endpoints, and tests against a local server. Default false.
   */
  allowPrivateNetworks?: boolean;
  /** CIDRs allowed even though they're private (`['10.1.2.0/24']`). */
  allowedAddresses?: readonly string[];
  /** Resolves a hostname to its addresses. Default: `Bun.dns.lookup`. */
  lookup?: WebhookLookup;
  /** Extra CA certificates (PEM) to trust, e.g. a private CA. */
  ca?: string | readonly string[];
}
