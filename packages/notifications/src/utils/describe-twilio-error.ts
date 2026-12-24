/** The code and message of a Twilio error body (`{ code, message, more_info, status }`). */
export function describeTwilioError(body: unknown): { code?: string; message?: string } {
  const b = body as { code?: unknown; message?: unknown } | null;

  if (typeof b !== 'object' || b === null) return {};

  return {
    ...(b.code === undefined || b.code === null ? {} : { code: String(b.code) }),
    ...(typeof b.message === 'string' ? { message: b.message } : {}),
  };
}
