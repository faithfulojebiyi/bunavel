import type { Mailer } from '@bunavel/mail';

export interface MailChannelOptions {
  /** The Mailer to send with. Default: MailModule's. */
  mailer?: Mailer;
  /**
   * Largest total size of a queued email's attachments, in bytes, before base64. They are
   * stored in the job (in Redis), so keep this small. Default 1 MiB (1_048_576), as
   * `bunavel/mail`'s own queue.
   */
  maxAttachmentBytes?: number;
}
