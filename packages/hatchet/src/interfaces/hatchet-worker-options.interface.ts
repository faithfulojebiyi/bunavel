import type { CreateWorkerOpts } from '@hatchet-dev/typescript-sdk/v1';

export interface HatchetWorkerOptions extends Pick<
  CreateWorkerOpts,
  'slots' | 'durableSlots' | 'labels'
> {
  /** The worker's name in Hatchet's dashboard. Default: `bunavel`. */
  name?: string;
  /**
   * Max ms `app.close()` waits for running tasks to finish. Then it aborts their
   * `ctx.abortController`, gives them up to 5 seconds to clean up, and Hatchet runs them again
   * on another worker. Default 30_000. A number >= 0; above 2^31-1 ms
   * (`Infinity` included) it waits as long as they take.
   */
  shutdownTimeout?: number;
  /**
   * Make bootstrap (`app.init()` / `app.listen()`) wait for the worker to register, and fail
   * if the first attempt fails. Default `false`: bootstrap doesn't wait, and the worker keeps
   * retrying in the background.
   */
  failOnError?: boolean;
}
