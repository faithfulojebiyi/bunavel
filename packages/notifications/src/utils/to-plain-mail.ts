import type { MailMessage, PreparedMessage } from '@bunavel/mail';

/**
 * A prepared (validated, rendered) message as a plain MailMessage for a queued job: final html
 * and text, attachments as base64. The worker's `mailer.send()` takes it as is.
 */
export function toPlainMail(m: PreparedMessage): MailMessage {
  return {
    from: m.from,
    to: m.to,
    cc: m.cc,
    bcc: m.bcc,
    replyTo: m.replyTo,
    subject: m.subject,
    ...(m.html === undefined ? {} : { html: m.html }),
    ...(m.text === undefined ? {} : { text: m.text }),
    attachments: m.attachments.map((a) => ({
      filename: a.filename,
      content: Buffer.from(a.content.buffer, a.content.byteOffset, a.content.byteLength).toString(
        'base64',
      ),
      encoding: 'base64' as const,
      contentType: a.contentType,
      ...(a.contentId === undefined ? {} : { contentId: a.contentId }),
    })),
    headers: m.headers,
    tags: m.tags,
    provider: m.provider,
  };
}
