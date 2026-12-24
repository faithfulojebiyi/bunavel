/** @internal How the HTTP channels POST. */
export interface PostOptions {
  body: string;
  headers: Readonly<Record<string, string>>;
  signal: AbortSignal;
  /** The provider's error code and message, from a failed answer's body. */
  describe?: (body: unknown) => { code?: string; message?: string };
}
