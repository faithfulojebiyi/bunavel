import type { StandardSchemaV1 } from '@bunavel/core/internal';
import type { CreateDurableTaskWorkflowOpts } from '@hatchet-dev/typescript-sdk/v1';

/**
 * A task's contract: its name and schemas, and Hatchet's own options (`retries`, `backoff`,
 * `executionTimeout`, `concurrency`, `rateLimits`, `onEvents`, `onCrons`, `idempotency`...).
 */
export interface TaskOptions<
  I extends StandardSchemaV1 | undefined = StandardSchemaV1 | undefined,
  O extends StandardSchemaV1 | undefined = StandardSchemaV1 | undefined,
> extends Omit<
  CreateDurableTaskWorkflowOpts<any, any>,
  'fn' | 'name' | 'inputValidator' | 'timeout' | 'batch'
> {
  /** Unique in the Hatchet tenant (within `namespace`), whatever its case. */
  readonly name: string;
  /**
   * Schema of the input (zod, valibot, any Standard Schema). Checked before a run is
   * triggered, and again on the worker, where the handler gets the parsed value.
   */
  readonly input?: I;
  /** Schema of the output. Checked on the worker, and it types what `run()` resolves to. */
  readonly output?: O;
  /** Those of a workflow: declare it with `defineWorkflow()`. */
  readonly steps?: never;
}
