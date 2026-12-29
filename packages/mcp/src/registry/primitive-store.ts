import type {
  McpEntry,
  McpPrimitives,
  McpPromptEntry,
  McpResourceEntry,
  McpResourceTemplateEntry,
  McpToolEntry,
} from './mcp-entries';
import { ResourceIndex } from './resource-index';

/** The primitives served, in registration order, with lookups by name and URI. */
export class PrimitiveStore implements McpPrimitives {
  private _tools: McpToolEntry[] = [];
  private _resources: McpResourceEntry[] = [];
  private _templates: McpResourceTemplateEntry[] = [];
  private _prompts: McpPromptEntry[] = [];
  private readonly byToolName = new Map<string, McpToolEntry>();
  private readonly byPromptName = new Map<string, McpPromptEntry>();
  private readonly byUri = new ResourceIndex();

  get tools(): readonly McpToolEntry[] {
    return this._tools;
  }

  get resources(): readonly McpResourceEntry[] {
    return this._resources;
  }

  get resourceTemplates(): readonly McpResourceTemplateEntry[] {
    return this._templates;
  }

  get prompts(): readonly McpPromptEntry[] {
    return this._prompts;
  }

  /** Whether the app serves any completions (a primitive with `complete`). */
  get completions(): boolean {
    return (
      this._prompts.some((p) => Object.keys(p.completers).length > 0) ||
      this._templates.some((t) => Object.keys(t.completers).length > 0)
    );
  }

  /** @internal */
  tool(name: string): McpToolEntry | undefined {
    return this.byToolName.get(name);
  }

  /** @internal */
  prompt(name: string): McpPromptEntry | undefined {
    return this.byPromptName.get(name);
  }

  /** @internal */
  resource(uri: string): McpResourceEntry | undefined {
    return this.byUri.get(uri);
  }

  /** @internal A fixed resource whose URI, fully decoded, is `uri`'s. */
  shadow(uri: string): McpResourceEntry | undefined {
    return this.byUri.shadow(uri);
  }

  /** Adds `entry`; throws when its name, URI or template is taken. */
  protected add(entry: McpEntry): void {
    switch (entry.kind) {
      case 'tool': {
        const clash = this.byToolName.get(entry.name);

        if (clash)
          throw new Error(
            `MCP tool "${entry.name}" is declared twice: ${clash.where} and ${entry.where}`,
          );

        this.byToolName.set(entry.name, entry);
        this._tools = [...this._tools, entry];
        break;
      }

      case 'prompt': {
        const clash = this.byPromptName.get(entry.name);

        if (clash)
          throw new Error(
            `MCP prompt "${entry.name}" is declared twice: ${clash.where} and ${entry.where}`,
          );

        this.byPromptName.set(entry.name, entry);
        this._prompts = [...this._prompts, entry];
        break;
      }

      case 'resource': {
        this.byUri.add(entry);
        this._resources = [...this._resources, entry];
        break;
      }

      case 'resource-template': {
        const clash = this._templates.find((t) => t.uriTemplate === entry.uriTemplate);

        if (clash)
          throw new Error(
            `MCP resource template "${entry.uriTemplate}" is declared twice: ${clash.where} and ${entry.where}`,
          );

        this._templates = [...this._templates, entry];
        break;
      }
    }
  }

  /** Removes `entry`; false when it isn't there. */
  protected remove(entry: McpEntry): boolean {
    switch (entry.kind) {
      case 'tool':
        if (this.byToolName.get(entry.name) !== entry) return false;

        this.byToolName.delete(entry.name);
        this._tools = this._tools.filter((e) => e !== entry);

        return true;
      case 'prompt':
        if (this.byPromptName.get(entry.name) !== entry) return false;

        this.byPromptName.delete(entry.name);
        this._prompts = this._prompts.filter((e) => e !== entry);

        return true;
      case 'resource':
        if (!this.byUri.remove(entry)) return false;

        this._resources = this._resources.filter((e) => e !== entry);

        return true;

      case 'resource-template': {
        const before = this._templates.length;

        this._templates = this._templates.filter((e) => e !== entry);

        return this._templates.length < before;
      }
    }
  }
}
