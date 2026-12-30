import type { CreateOnFailureTaskOpts } from '@hatchet-dev/typescript-sdk/v1';

/** Hatchet's options for the run of a failure handler: `retries`, `backoff`, `executionTimeout`... */
export type FailureOptions = Omit<
  CreateOnFailureTaskOpts<any, any>,
  'fn' | 'name' | 'parents' | 'batch' | 'concurrency'
>;
