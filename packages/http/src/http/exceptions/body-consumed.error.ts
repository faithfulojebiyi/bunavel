/**
 * Thrown when the request body was already consumed (middleware read `ctx.req` directly):
 * a server bug, so it answers a logged 500 rather than a 400.
 */
export class BodyConsumedError extends TypeError {
  constructor() {
    super(
      'Request body was already read; read it with ctx.readBody(), ctx.formData() or ctx.multipart()',
    );
    this.name = 'BodyConsumedError';
  }
}
