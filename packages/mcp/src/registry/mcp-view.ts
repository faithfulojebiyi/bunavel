import type { McpServing } from '../interfaces/mcp-serving.interface';
import type {
  McpPrimitives,
  McpPromptEntry,
  McpResourceEntry,
  McpResourceTemplateEntry,
  McpToolEntry,
} from './mcp-entries';

/** The primitives one request is served, with lookups. */
export interface McpView extends McpPrimitives {
  tool(name: string): McpToolEntry | undefined;
  prompt(name: string): McpPromptEntry | undefined;
  resource(uri: string): McpResourceEntry | undefined;
  template(uriTemplate: string): McpResourceTemplateEntry | undefined;
  /** The fixed resource (visible or not) a template would read under another spelling of its URI. */
  shadow(uri: string): McpResourceEntry | undefined;
}

type Filter = (
  primitives: McpPrimitives,
  serving: McpServing,
) => Partial<McpPrimitives> | Promise<Partial<McpPrimitives>>;

export interface ViewSource extends McpPrimitives {
  tool(name: string): McpToolEntry | undefined;
  prompt(name: string): McpPromptEntry | undefined;
  resource(uri: string): McpResourceEntry | undefined;
  shadow(uri: string): McpResourceEntry | undefined;
}

/** Every primitive, as a view. */
export function fullView(source: ViewSource): McpView {
  return {
    get tools() {
      return source.tools;
    },
    get resources() {
      return source.resources;
    },
    get resourceTemplates() {
      return source.resourceTemplates;
    },
    get prompts() {
      return source.prompts;
    },
    tool: (name) => source.tool(name),
    prompt: (name) => source.prompt(name),
    resource: (uri) => source.resource(uri),
    shadow: (uri) => source.shadow(uri),
    template: (t) => source.resourceTemplates.find((e) => e.uriTemplate === t),
  };
}

/**
 * The view `filter` keeps for one request. Only entries of the registry count: one the
 * filter made up is dropped, so a filter can hide primitives but never add any.
 */
export async function filteredView(
  source: ViewSource,
  filter: Filter,
  serving: McpServing,
): Promise<McpView> {
  const all: McpPrimitives = {
    tools: source.tools,
    resources: source.resources,
    resourceTemplates: source.resourceTemplates,
    prompts: source.prompts,
  };
  const kept = await filter(all, serving);

  const pick = <T>(full: readonly T[], subset: readonly T[] | undefined): readonly T[] => {
    if (subset === undefined) return full;

    const allowed = new Set(subset);

    return full.filter((e) => allowed.has(e));
  };

  const tools = pick(source.tools, kept?.tools);
  const resources = pick(source.resources, kept?.resources);
  const resourceTemplates = pick(source.resourceTemplates, kept?.resourceTemplates);
  const prompts = pick(source.prompts, kept?.prompts);
  const toolSet = new Set(tools);
  const promptSet = new Set(prompts);
  const resourceSet = new Set(resources);

  return {
    tools,
    resources,
    resourceTemplates,
    prompts,
    tool: (name) => {
      const e = source.tool(name);

      return e && toolSet.has(e) ? e : undefined;
    },
    prompt: (name) => {
      const e = source.prompt(name);

      return e && promptSet.has(e) ? e : undefined;
    },
    shadow: (uri) => source.shadow(uri),
    resource: (uri) => {
      const e = source.resource(uri);

      return e && resourceSet.has(e) ? e : undefined;
    },
    template: (t) => resourceTemplates.find((e) => e.uriTemplate === t),
  };
}
