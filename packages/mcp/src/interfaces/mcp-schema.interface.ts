import type { StandardSchemaV1 } from '@bunavel/core';

/** Options a Standard JSON Schema converter takes (https://standardschema.dev/json-schema). */
export interface JsonSchemaOptions {
  readonly target: 'draft-2020-12' | 'draft-07' | ({} & string);
  readonly libraryOptions?: Record<string, unknown> | undefined;
}

/**
 * A schema MCP can validate with and advertise: a Standard Schema that also implements
 * Standard JSON Schema (`~standard.jsonSchema`). Zod 4.2+ and ArkType schemas are, as they
 * are; Valibot through `toStandardJsonSchema()` from `@valibot/to-json-schema`. Other
 * Standard Schemas work with the module's `schemaConverter` option.
 */
export interface McpSchema<Input = unknown, Output = Input> extends StandardSchemaV1<
  Input,
  Output
> {
  readonly '~standard': StandardSchemaV1.Props<Input, Output> & {
    readonly jsonSchema?: {
      readonly input: (options: JsonSchemaOptions) => Record<string, unknown>;
      readonly output: (options: JsonSchemaOptions) => Record<string, unknown>;
    };
  };
}

/** Turns a schema into JSON Schema 2020-12, for Standard Schemas without `~standard.jsonSchema`. */
export type McpSchemaConverter = (
  schema: StandardSchemaV1,
  io: 'input' | 'output',
) => Record<string, unknown> | undefined;
