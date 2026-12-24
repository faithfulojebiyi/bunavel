// The SSRF-safe delivery alone, for packages that POST to user-given URLs without the rest of
// webhooks (bunavel/notifications' webhook and Slack channels). Not a bunavel/* entry.
export {
  HttpWebhookTransport,
  readBounded,
  type HttpWebhookTransportOptions,
  type WebhookLookup,
} from './outgoing/http.transport';
export { UrlPolicy, type UrlPolicyOptions } from './security/url-policy';
export { InvalidWebhookEndpointError, WebhookDestinationBlockedError } from './errors';
