import type { McpExecutionContext } from '../execution/mcp-execution-context';
import type { McpSchema } from './mcp-schema.interface';
import type { Annotations, CacheHint, Icon, ToolAnnotations } from './protocol.interface';

interface PrimitiveOptions {
  /** Display name for people (`name` is for programs). */
  title?: string;
  /** What it does. The model reads it to decide when to use it: worth writing well. */
  description?: string;
  icons?: Icon[];
  /** The primitive's `_meta`, advertised as given. */
  _meta?: Record<string, unknown>;
  /**
   * OAuth scopes the caller's token must carry, all of them (HTTP, with the module's `auth`
   * option). A call without them gets HTTP 403 `insufficient_scope` naming these scopes, so
   * the client can ask for them (step-up authorization), before any guard runs. Not checked
   * over stdio, where credentials come from the environment.
   */
  scopes?: string[];
}

/**
 * Suggests values for one argument as the user types it (`completion/complete`): a function, or
 * the name of a method of the same class, called on the provider instance with the same
 * arguments (so it can use the class's injected services).
 */
export type McpCompleter = (
  value: string,
  context: { arguments: Record<string, string>; ctx: McpExecutionContext },
) => string[] | Promise<string[]>;

export interface ToolOptions extends PrimitiveOptions {
  /**
   * Unique among the server's tools: 1 to 128 of `A-Z a-z 0-9 _ - .`, not starting or ending
   * with `-` or `.`. Defaults to the method name.
   */
  name?: string;
  /**
   * The arguments, an object schema: validated before the method runs (a failure is a tool
   * result with `isError: true`, which the model can correct) and advertised in `tools/list`.
   * Without one the tool takes no arguments. A property's `x-mcp-header` (zod:
   * `.meta({ 'x-mcp-header': 'Region' })`) mirrors it into an `Mcp-Param-Region` header,
   * which the server checks against the body.
   */
  inputSchema?: McpSchema;
  /**
   * The structured result: the method's return value becomes `structuredContent` (and a JSON
   * text block), validated against it before it leaves the server.
   */
  outputSchema?: McpSchema;
  /** Hints for clients: `readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`. */
  annotations?: ToolAnnotations;
}

export interface ResourceOptions extends PrimitiveOptions {
  /** The resource's absolute URI, e.g. `config://app`. Unique among the server's resources. */
  uri: string;
  /** Defaults to the method name. */
  name?: string;
  /** The MIME type of what the method returns, for strings and bytes. */
  mimeType?: string;
  /** Size in bytes, when known. */
  size?: number;
  annotations?: Annotations;
  /** Caching hints for `resources/read` results (2026-07-28). Defaults to the module's. */
  cache?: CacheHint;
}

export interface ResourceTemplateOptions extends PrimitiveOptions {
  /** An RFC 6570 URI template, e.g. `notes://{id}`. The method receives its variables. */
  uriTemplate: string;
  /** Defaults to the method name. */
  name?: string;
  mimeType?: string;
  annotations?: Annotations;
  cache?: CacheHint;
  /** Completions for the template's variables, by name: a function or a method name. */
  complete?: Record<string, McpCompleter | string>;
}

export interface PromptOptions extends PrimitiveOptions {
  /** Unique among the server's prompts. Defaults to the method name. */
  name?: string;
  /**
   * The arguments, an object schema of string properties: validated before the method runs
   * and advertised property by property (with descriptions) as prompt arguments.
   */
  argsSchema?: McpSchema;
  /** Completions for the prompt's arguments, by name: a function or a method name. */
  complete?: Record<string, McpCompleter | string>;
}

export type McpPrimitiveKind = 'tool' | 'resource' | 'resource-template' | 'prompt';

/** What the primitive decorators record (internal). */
export type McpPrimitiveDef =
  | { kind: 'tool'; key: string; options: ToolOptions }
  | { kind: 'resource'; key: string; options: ResourceOptions }
  | { kind: 'resource-template'; key: string; options: ResourceTemplateOptions }
  | { kind: 'prompt'; key: string; options: PromptOptions };
