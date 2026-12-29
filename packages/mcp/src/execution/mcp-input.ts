import type { McpSchema } from '../interfaces/mcp-schema.interface';
import type {
  CreateMessageRequest,
  ElicitationPrimitive,
  ElicitRequest,
  ListRootsRequest,
} from '../interfaces/protocol.interface';

type FormSchema = Extract<ElicitRequest['params'], { requestedSchema: unknown }>['requestedSchema'];

function formSchema(schema: FormSchema | McpSchema): FormSchema {
  const standard = (schema as McpSchema)['~standard'];

  if (!standard) return schema as FormSchema;

  const convert = standard.jsonSchema?.input;

  if (typeof convert !== 'function')
    throw new TypeError(
      `McpInput.elicit(): the "${standard.vendor}" schema cannot produce JSON Schema`,
    );

  const { $schema: _, ...json } = convert({ target: 'draft-2020-12' });

  return {
    ...json,
    type: 'object',
    properties: (json.properties ?? {}) as Record<string, ElicitationPrimitive>,
  } as FormSchema;
}

/**
 * Builds the requests `ctx.inputRequired({ inputRequests })` sends the client (multi
 * round-trip requests, 2026-07-28). Keys are yours; the answers come back under them in
 * `ctx.inputResponse(key)`.
 */
export const McpInput = {
  /**
   * Asks the user to fill in a form: flat properties of strings, numbers, booleans and enums.
   * `schema` is a JSON Schema or an object schema (zod) that converts to one.
   */
  elicit(message: string, schema: FormSchema | McpSchema): ElicitRequest {
    return {
      method: 'elicitation/create',
      params: { mode: 'form', message, requestedSchema: formSchema(schema) },
    };
  },

  /** Sends the user to a URL (sign-in, payment) outside the client; it retries once they're done. */
  elicitUrl(message: string, url: string): ElicitRequest {
    return { method: 'elicitation/create', params: { mode: 'url', message, url } };
  },

  /** Asks the client's model for a completion (sampling is deprecated in 2026-07-28). */
  sample(params: CreateMessageRequest['params']): CreateMessageRequest {
    return { method: 'sampling/createMessage', params };
  },

  /** Asks for the client's roots (deprecated in 2026-07-28). */
  roots(): ListRootsRequest {
    return { method: 'roots/list' };
  },
};
