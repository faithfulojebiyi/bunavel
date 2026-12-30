import type { StandardSchemaV1 } from '@bunavel/core/internal';

/**
 * The input schema to show in Hatchet's dashboard. The SDK converts a zod 4 schema to JSON
 * Schema as it registers the task, and fails the registration for one that has no JSON Schema
 * (a transform, `z.date()`): leave those out, and schemas of other libraries.
 */
export function dashboardSchema(schema: StandardSchemaV1 | undefined): object | undefined {
  const zod = schema as { _zod?: unknown; toJSONSchema?: () => unknown } | undefined;

  if (!zod?._zod || typeof zod.toJSONSchema !== 'function') return undefined;

  try {
    zod.toJSONSchema();

    return zod;
  } catch {
    return undefined;
  }
}
