import type { StandardSchemaV1 } from '@bunavel/core';
import { isThenable } from '@bunavel/core/internal';
import type { McpSchema, McpSchemaConverter } from '../interfaces/mcp-schema.interface';

export type JsonSchema = Record<string, unknown>;

/** A schema checked at boot: its JSON Schema computed once, its validation as the library does it. */
export interface PreparedSchema {
  readonly json: JsonSchema;
  validate(
    value: unknown,
  ): StandardSchemaV1.Result<unknown> | Promise<StandardSchemaV1.Result<unknown>>;
}

/**
 * Checks `schema` is a Standard Schema MCP can advertise and converts it to JSON Schema
 * 2020-12 once. Argument schemas (`io: 'input'`) must describe objects.
 */
export function prepareSchema(
  schema: McpSchema,
  where: string,
  io: 'input' | 'output',
  converter: McpSchemaConverter | undefined,
): PreparedSchema {
  const standard = (schema as Partial<McpSchema> | undefined)?.['~standard'];

  if (!standard || typeof standard.validate !== 'function')
    throw new TypeError(
      `${where}: not a Standard Schema. Pass a Zod 4.2+ schema (z.object({ ... })), an ArkType type or a Valibot schema wrapped with toStandardJsonSchema()`,
    );

  let json: JsonSchema | undefined;

  try {
    json = converter?.(schema, io);

    if (json === undefined) {
      const convert = standard.jsonSchema?.[io];

      if (typeof convert !== 'function')
        throw new TypeError(
          `the "${standard.vendor}" schema cannot produce JSON Schema (no ~standard.jsonSchema): Zod needs 4.2+, Valibot toStandardJsonSchema(); or set the module's schemaConverter`,
        );

      json = convert({ target: 'draft-2020-12' });
    }
  } catch (error) {
    throw new TypeError(`${where}: ${(error as Error).message}`, { cause: error });
  }

  if (typeof json !== 'object' || json === null || Array.isArray(json))
    throw new TypeError(`${where}: the schema's JSON Schema is not an object`);

  if (io === 'input') {
    if (json.type !== undefined && json.type !== 'object')
      throw new TypeError(
        `${where}: arguments are an object, and this schema describes ${JSON.stringify(json.type)}. Wrap it in z.object({ ... })`,
      );

    json = { ...json, type: 'object' };
  }

  return {
    json,
    validate: (value) => standard.validate(value),
  };
}

/** Runs a prepared schema: the parsed value, or the issues as one readable line. */
export function runSchema(
  schema: PreparedSchema,
  value: unknown,
):
  | { ok: true; value: unknown }
  | { ok: false; message: string }
  | Promise<{ ok: true; value: unknown } | { ok: false; message: string }> {
  const settle = (result: StandardSchemaV1.Result<unknown>) =>
    result.issues
      ? { ok: false as const, message: formatIssues(result.issues) }
      : { ok: true as const, value: result.value };
  const result = schema.validate(value);

  return isThenable(result) ? Promise.resolve(result).then(settle) : settle(result);
}

export function formatIssues(issues: ReadonlyArray<StandardSchemaV1.Issue>): string {
  return issues
    .map((issue) => {
      const path = (issue.path ?? [])
        .map((p) => String(typeof p === 'object' ? p.key : p))
        .join('.');

      return path ? `${path}: ${issue.message}` : issue.message;
    })
    .join('; ');
}
