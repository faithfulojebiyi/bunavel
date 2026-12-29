import type { JsonObject } from '../interfaces/protocol.interface';
import { isPlainObject } from './jsonrpc';

const REF_DATA_KEYS = new Set(['const', 'enum', 'default', 'examples']);

/** Re-points `$ref`s at the old root to the schema's new place under `properties.result`. */
const SCHEMA_MAPS = new Set([
  'properties',
  'patternProperties',
  'dependentSchemas',
  '$defs',
  'definitions',
]);

function mapSchemas(map: JsonObject): JsonObject {
  return Object.fromEntries(Object.entries(map).map(([name, s]) => [name, rewriteRefs(s)]));
}

function rewriteRefs(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(rewriteRefs);

  if (!isPlainObject(node)) return node;

  const out: JsonObject = {};

  for (const [key, value] of Object.entries(node)) {
    // Maps of named subschemas: their keys are names (`default` is a fine property name).
    if (SCHEMA_MAPS.has(key) && isPlainObject(value)) out[key] = mapSchemas(value);
    else if (REF_DATA_KEYS.has(key)) out[key] = value;
    else if (
      key === '$ref' &&
      typeof value === 'string' &&
      value.startsWith('#') &&
      !/^#\/(\$defs|definitions)\//.test(value)
    )
      out[key] = `#/properties/result${value.slice(1)}`;
    else out[key] = rewriteRefs(value);
  }

  return out;
}

/** A 2025-era output schema: a non-object root wrapped as `{ result }`, with `$defs` kept at the root. */
export function wrapOutputSchema(schema: JsonObject): JsonObject | undefined {
  if (describesObject(schema)) return undefined;

  const { $defs, definitions, ...natural } = schema;
  const $schema = schema.$schema;

  return {
    ...($schema !== undefined && { $schema }),
    type: 'object',
    properties: { result: rewriteRefs(natural) },
    required: ['result'],
    // A `#` inside a definition meant the old root, now `result`.
    ...(isPlainObject($defs) && { $defs: mapSchemas($defs) }),
    ...(isPlainObject(definitions) && { definitions: mapSchemas(definitions) }),
  };
}

/** Whether a schema's root is an object: `type: 'object'`, or a root `$ref` to an object definition. */
function describesObject(schema: JsonObject): boolean {
  if (schema.type === 'object') return true;

  const ref =
    typeof schema.$ref === 'string' ? /^#\/(\$defs|definitions)\/([^/]+)$/.exec(schema.$ref) : null;
  const target = ref ? (schema[ref[1]!] as JsonObject | undefined)?.[ref[2]!] : undefined;

  return isPlainObject(target) && target.type === 'object';
}
