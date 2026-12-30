import type { StandardSchemaV1 } from '@bunavel/core/internal';
import { HatchetValidationError } from '../errors';
import type { Awaitable } from '../hatchet.types';

/**
 * `value` parsed by `schema`, or a HatchetValidationError. Synchronous when the schema is: a
 * durable task that triggers several children at once must trigger them in the same order on
 * every replay, which waiting on each check could change.
 */
export function validate(
  schema: StandardSchemaV1 | undefined,
  value: unknown,
  taskName: string,
  kind: 'input' | 'output',
): Awaitable<unknown> {
  if (!schema) return value;

  const settle = (result: StandardSchemaV1.Result<unknown>): unknown => {
    if (result.issues) throw new HatchetValidationError(taskName, kind, result.issues);

    return result.value;
  };

  const result = schema['~standard'].validate(value);

  return result instanceof Promise ? result.then(settle) : settle(result);
}
