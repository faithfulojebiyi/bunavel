import type { McpStep } from '../execution/compile-primitive';
import type { PrimitiveInfo } from '../execution/mcp-execution-context';
import type {
  McpCompleter,
  PromptOptions,
  ResourceOptions,
  ResourceTemplateOptions,
  ToolOptions,
} from '../interfaces/primitive-options.interface';
import type { JsonObject } from '../interfaces/protocol.interface';
import type { ParamHeader } from '../utils/param-headers';
import type { PreparedSchema } from '../utils/prepare-schema';
import type { UriTemplate } from '../utils/uri-template';

interface BaseEntry {
  readonly name: string;
  /** Where it was declared, for messages: `NotesTools.add`. */
  readonly where: string;
  /** @internal The compiled pipeline: guards, interceptors, filters, the method. */
  readonly step: McpStep;
  /** @internal Guards and filters around `ctx._run()`: completions run behind it. */
  readonly guarded: McpStep;
  /** @internal */
  readonly info: PrimitiveInfo;
  /** @internal What `tools/list` (or its kind's list) advertises, built once. */
  readonly definition: JsonObject;
}

export interface McpToolEntry extends BaseEntry {
  readonly kind: 'tool';
  readonly options: ToolOptions;
  /** @internal */
  readonly input: PreparedSchema | undefined;
  /** @internal */
  readonly output: PreparedSchema | undefined;
  /** @internal The input schema's `x-mcp-header` declarations. */
  readonly paramHeaders: readonly ParamHeader[];
  /** @internal The definition for 2025-era clients (a non-object output schema wrapped as `{ result }`). */
  readonly legacyDefinition: JsonObject;
  /** @internal Whether 2025-era structured content is wrapped as `{ result }`. */
  readonly wrapsLegacyOutput: boolean;
}

export interface McpResourceEntry extends BaseEntry {
  readonly kind: 'resource';
  readonly uri: string;
  readonly options: ResourceOptions;
}

export interface McpResourceTemplateEntry extends BaseEntry {
  readonly kind: 'resource-template';
  readonly uriTemplate: string;
  readonly options: ResourceTemplateOptions;
  /** @internal */
  readonly template: UriTemplate;
  /** @internal */
  readonly completers: Readonly<Record<string, McpCompleter | string>>;
}

export interface McpPromptEntry extends BaseEntry {
  readonly kind: 'prompt';
  readonly options: PromptOptions;
  /** @internal */
  readonly args: PreparedSchema | undefined;
  /** @internal */
  readonly completers: Readonly<Record<string, McpCompleter | string>>;
}

export type McpEntry = McpToolEntry | McpResourceEntry | McpResourceTemplateEntry | McpPromptEntry;

/**
 * The tools, resources, resource templates and prompts one request is served: what the
 * `filter` option receives (all of them) and returns (the ones kept).
 */
export interface McpPrimitives {
  tools: readonly McpToolEntry[];
  resources: readonly McpResourceEntry[];
  resourceTemplates: readonly McpResourceTemplateEntry[];
  prompts: readonly McpPromptEntry[];
}
