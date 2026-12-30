import type { StandardSchemaV1 } from '@bunavel/core/internal';
import { NonRetryableError } from './utils/peers';

/**
 * A task's input or output doesn't match its schema. Thrown to the caller, with nothing
 * triggered, or on the worker, where it fails the run without retries. `issues` are the
 * schema's, so `validationErrors()` from `bunavel` maps it to a 400 like any schema error.
 */
export class HatchetValidationError extends NonRetryableError {
  override readonly name = 'HatchetValidationError';

  constructor(
    readonly taskName: string,
    readonly kind: 'input' | 'output',
    readonly issues: readonly StandardSchemaV1.Issue[],
  ) {
    super(`Invalid ${kind} for Hatchet task "${taskName}": ${issues.map(describe).join(', ')}`);
  }
}

/** A run that `run()` waited for failed. `errors` are the messages Hatchet recorded. */
export class HatchetRunFailedError extends Error {
  override readonly name = 'HatchetRunFailedError';

  constructor(
    readonly taskName: string,
    readonly errors: readonly string[],
  ) {
    super(`Hatchet task "${taskName}" failed: ${errors.join('; ')}`);
  }
}

function describe(issue: StandardSchemaV1.Issue): string {
  const path = (issue.path ?? [])
    .map((p) => String(typeof p === 'object' && p !== null ? p.key : p))
    .join('.');

  return path ? `${path}: ${issue.message}` : issue.message;
}
