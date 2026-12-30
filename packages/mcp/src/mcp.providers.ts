import type { Provider } from '@bunavel/core';
import { McpAuthGate } from './auth/mcp-auth-gate';
import type { McpModuleOptions } from './interfaces/mcp-module-options.interface';
import { McpExplorer } from './mcp.explorer';
import { McpMount } from './mcp.mount';
import { McpMetadataMount } from './mcp-metadata.mount';
import { McpNotifier } from './mcp-notifier';
import { McpRegistry } from './mcp-registry';
import { McpDispatcher } from './protocol/mcp-dispatcher';
import { McpHttpHandler } from './transport/http-handler';
import { McpStdio } from './transport/mcp-stdio';
import { checkAllowLists } from './transport/origin-check';

/** Checks the options at boot, rather than on the first request. */
export function checkOptions(options: McpModuleOptions): McpModuleOptions {
  if (!options || typeof options.name !== 'string' || typeof options.version !== 'string')
    throw new TypeError(
      'McpModule: name and version are required (they are reported to clients as serverInfo)',
    );

  const path = options.path;

  if (path !== undefined && path !== false && (typeof path !== 'string' || !path.startsWith('/')))
    throw new TypeError(
      `McpModule: path must start with "/" (or be false), got ${JSON.stringify(path)}`,
    );

  if (
    options.pageSize !== undefined &&
    !(Number.isSafeInteger(options.pageSize) && options.pageSize > 0)
  )
    throw new TypeError('McpModule: pageSize must be a positive integer');

  checkAllowLists(options.http);

  const auth = options.auth;

  if (auth) {
    if (!auth.verifier) throw new TypeError('McpModule: auth.verifier is required');

    if (!isHttpUrl(auth.resource))
      throw new TypeError(
        "McpModule: auth.resource must be the server's absolute http(s) URL, e.g. https://api.example.com/mcp",
      );

    if (
      !Array.isArray(auth.authorizationServers) ||
      auth.authorizationServers.length === 0 ||
      !auth.authorizationServers.every(isHttpUrl)
    )
      throw new TypeError(
        'McpModule: auth.authorizationServers needs at least one issuer URL, each absolute http(s)',
      );
  }

  return options;
}

/** An absolute http: or https: URL (`localhost:3000/mcp` parses, with `localhost:` as scheme). */
const isHttpUrl = (value: unknown): boolean =>
  typeof value === 'string' && /^https?:$/.test(URL.parse(value)?.protocol ?? '');

export const MCP_PROVIDERS: Provider[] = [
  McpNotifier,
  McpExplorer,
  McpRegistry,
  McpDispatcher,
  McpAuthGate,
  McpHttpHandler,
  McpStdio,
  McpMount,
  McpMetadataMount,
];

export const MCP_EXPORTS = [McpRegistry, McpNotifier, McpStdio];
