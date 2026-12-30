/** The handlers running now, so a shutdown that can't wait for them can tell them to stop. */
export class RunningHandlers {
  readonly #controllers = new Set<AbortController>();

  async track<T>(ctx: unknown, run: () => Promise<T>): Promise<T> {
    const controller = (ctx as { abortController?: AbortController } | undefined)?.abortController;

    if (!controller) return run();

    this.#controllers.add(controller);

    try {
      return await run();
    } finally {
      this.#controllers.delete(controller);
    }
  }

  /**
   * Abort `ctx.abortController` of each. The SDK then reports nothing for them, neither success
   * nor failure, so Hatchet runs them again on another worker, even a task without retries.
   */
  abort(): void {
    for (const controller of this.#controllers)
      controller.abort(new DOMException('The app is shutting down', 'AbortError'));
  }
}
