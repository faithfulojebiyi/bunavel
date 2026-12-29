import type { ModuleRef } from '@bunavel/core';

/**
 * Where McpModule builds an app class (a verifier, a runtime primitive's global enhancer), in
 * order: the modules that import McpModule (they configured it), the app's root, McpModule.
 */
function appModules(mcp: ModuleRef): ModuleRef[] {
  const { modules, root } = mcp.container;
  const importers = modules.filter((m) => m.imports.includes(mcp));

  return [...new Set([...importers, ...(root ? [root] : []), mcp])];
}

/**
 * `build(mod)` in the first of those modules that sees what it injects. Only a "Cannot resolve"
 * naming the module tried moves on: any other failure (a dependency's own) is thrown as is.
 */
export function inAppModule<T>(mcp: ModuleRef, build: (mod: ModuleRef) => T): T {
  let unresolved: unknown;

  for (const mod of appModules(mcp))
    try {
      return build(mod);
    } catch (error) {
      const unseen =
        error instanceof Error &&
        error.message.startsWith('Cannot resolve ') &&
        error.message.includes(` in module ${mod.name}`);

      if (!unseen) throw error;

      unresolved ??= error;
    }

  throw unresolved;
}
