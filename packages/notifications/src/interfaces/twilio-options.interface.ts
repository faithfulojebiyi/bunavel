export interface TwilioOptions {
  /** The account SID (`AC...`): the path of every request. */
  accountSid: string;
  /** The auth token, or an API key's secret with `apiKeySid`. */
  authToken: string;
  /** Authenticate with an API key (`SK...`) instead of the account SID. */
  apiKeySid?: string;
  /** The default sender number, unless a message names its own. Not with `messagingServiceSid`. */
  from?: string;
  /**
   * Send through a Messaging Service instead of one number (`MG...`). Not with `from`; a message
   * that names its own `from` is sent from that number instead.
   */
  messagingServiceSid?: string;
  /** The API's base URL. Default `'https://api.twilio.com'`. */
  baseUrl?: string;
}
