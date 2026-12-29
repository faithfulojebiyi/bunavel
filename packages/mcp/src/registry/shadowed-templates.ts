import type { McpResourceEntry, McpResourceTemplateEntry } from './mcp-entries';

/**
 * Templates a fixed resource takes every read from: one with parameters whose URI without them
 * is a fixed resource's (`search://items{?q}` beside `search://items`) can never be served.
 */
export function shadowedTemplates(
  resources: readonly McpResourceEntry[],
  templates: readonly McpResourceTemplateEntry[],
): string[] {
  const warnings: string[] = [];

  for (const template of templates) {
    // Only parameters, after a literal: every URI it matches has that literal as its base.
    const base = template.uriTemplate.replace(/\{[?&;][^}]*\}/g, '');

    if (base === template.uriTemplate || base.includes('{')) continue;

    for (const fixed of resources)
      if (template.template.matchWithBase(fixed.uri)?.base === fixed.uri)
        warnings.push(
          `MCP resource template "${template.uriTemplate}" (${template.where}) is never served: ` +
            `the fixed resource "${fixed.uri}" (${fixed.where}) takes its URIs, with any parameters`,
        );
  }

  return warnings;
}
