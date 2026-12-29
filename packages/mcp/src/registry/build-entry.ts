import type { McpStep } from '../execution/compile-primitive';
import type { PrimitiveInfo } from '../execution/mcp-execution-context';
import type { McpSchemaConverter } from '../interfaces/mcp-schema.interface';
import type { McpPrimitiveDef } from '../interfaces/primitive-options.interface';
import type { JsonObject } from '../interfaces/protocol.interface';
import { scanParamHeaders } from '../utils/param-headers';
import { prepareSchema } from '../utils/prepare-schema';
import { wrapOutputSchema } from '../protocol/output-schema';
import { UriTemplate } from '../utils/uri-template';
import { assertName, assertScopes, assertToolName } from '../utils/names';
import type { McpEntry } from './mcp-entries';

/** Copies the fields that are set: undefined never reaches the wire. */
function defined(values: Record<string, unknown>): JsonObject {
  const out: JsonObject = {};

  for (const [k, v] of Object.entries(values)) if (v !== undefined) out[k] = v;

  return out;
}

/** Checks a primitive's options and builds its registry entry and advertised definition. */
export function buildEntry(
  def: McpPrimitiveDef,
  where: string,
  steps: { step: McpStep; guarded: McpStep },
  info: PrimitiveInfo,
  converter: McpSchemaConverter | undefined,
): McpEntry {
  const { title, description, icons, _meta, scopes } = def.options;

  assertScopes(scopes, where);

  const common = { where, ...steps, info };

  switch (def.kind) {
    case 'tool': {
      const name = def.options.name ?? def.key;

      assertToolName(name, where);

      const input = def.options.inputSchema
        ? prepareSchema(def.options.inputSchema, `${where} inputSchema`, 'input', converter)
        : undefined;
      const output = def.options.outputSchema
        ? prepareSchema(def.options.outputSchema, `${where} outputSchema`, 'output', converter)
        : undefined;
      const inputJson = input?.json ?? { type: 'object', properties: {} };
      const definition = defined({
        name,
        title,
        description,
        inputSchema: inputJson,
        outputSchema: output?.json,
        annotations: def.options.annotations,
        icons,
        _meta,
      });
      const wrapped = output ? wrapOutputSchema(output.json) : undefined;

      return {
        kind: 'tool',
        name,
        options: def.options,
        input,
        output,
        paramHeaders: scanParamHeaders(inputJson, `${where} inputSchema`),
        definition,
        legacyDefinition: wrapped ? { ...definition, outputSchema: wrapped } : definition,
        wrapsLegacyOutput: wrapped !== undefined,
        ...common,
      };
    }

    case 'resource': {
      const name = def.options.name ?? def.key;

      assertName(name, where, 'resource');

      // Decorators check this already; runtime registration comes straight here.
      if (typeof def.options.uri !== 'string' || !URL.canParse(def.options.uri))
        throw new TypeError(
          `${where}: the resource needs an absolute { uri }, e.g. "config://app"`,
        );

      return {
        kind: 'resource',
        name,
        uri: def.options.uri,
        options: def.options,
        definition: defined({
          uri: def.options.uri,
          name,
          title,
          description,
          mimeType: def.options.mimeType,
          size: def.options.size,
          annotations: def.options.annotations,
          icons,
          _meta,
        }),
        ...common,
      };
    }

    case 'resource-template': {
      const name = def.options.name ?? def.key;

      assertName(name, where, 'resource template');

      const template = new UriTemplate(def.options.uriTemplate);
      const completers = def.options.complete ?? {};

      for (const key of Object.keys(completers))
        if (!template.variableNames.includes(key))
          throw new TypeError(
            `${where}: complete.${key} names no variable of "${def.options.uriTemplate}"`,
          );

      return {
        kind: 'resource-template',
        name,
        uriTemplate: def.options.uriTemplate,
        options: def.options,
        template,
        completers,
        definition: defined({
          uriTemplate: def.options.uriTemplate,
          name,
          title,
          description,
          mimeType: def.options.mimeType,
          annotations: def.options.annotations,
          icons,
          _meta,
        }),
        ...common,
      };
    }

    case 'prompt': {
      const name = def.options.name ?? def.key;

      assertName(name, where, 'prompt');

      const args = def.options.argsSchema
        ? prepareSchema(def.options.argsSchema, `${where} argsSchema`, 'input', converter)
        : undefined;
      const properties = (args?.json.properties ?? {}) as Record<
        string,
        { description?: string; title?: string }
      >;
      const required = new Set((args?.json.required as string[] | undefined) ?? []);
      const completers = def.options.complete ?? {};

      for (const key of Object.keys(completers))
        if (!(key in properties))
          throw new TypeError(`${where}: complete.${key} names no argument of the prompt`);

      return {
        kind: 'prompt',
        name,
        options: def.options,
        args,
        completers,
        definition: defined({
          name,
          title,
          description,
          arguments: args
            ? Object.entries(properties).map(([arg, prop]) =>
                defined({
                  name: arg,
                  title: prop?.title,
                  description: prop?.description,
                  required: required.has(arg),
                }),
              )
            : undefined,
          icons,
          _meta,
        }),
        ...common,
      };
    }
  }
}
