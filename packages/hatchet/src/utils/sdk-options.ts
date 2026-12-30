import type { HatchetContract } from '../interfaces/workflow-options.interface';
import { dashboardSchema } from './dashboard-schema';

/** `contract` as the SDK takes it, without its handlers: what is left out is bunavel's. */
export function sdkOptions(
  contract: HatchetContract,
  namespace = '',
): Record<string, unknown> & { name: string } {
  const {
    input,
    output: _output,
    steps: _steps,
    idempotency,
    ...options
  } = contract as HatchetContract & { output?: unknown; steps?: unknown };
  const inputValidator = dashboardSchema(input);

  return {
    ...options,
    ...(inputValidator && { inputValidator }),
    ...(idempotency && {
      idempotency: {
        ...idempotency,
        expression: ownKey(`${namespace}${contract.name}`, idempotency.expression),
      },
    }),
  };
}

/**
 * Hatchet compares idempotency keys across all tasks of a tenant: of two tasks with the key
 * `input.orderId`, only the first would run for an order. The name in front keeps them apart.
 */
function ownKey(name: string, expression: string): string {
  return `${JSON.stringify(`${name.toLowerCase()}:`)} + string(${expression})`;
}
