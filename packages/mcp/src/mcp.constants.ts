import { InjectionToken } from '@bunavel/core';
import type { McpModuleOptions } from './interfaces/mcp-module-options.interface';

export const MCP_OPTIONS = new InjectionToken<McpModuleOptions>('MCP_OPTIONS');

/** Class metadata: the primitives a provider's methods declare (an own list per class). */
export const MCP_PRIMITIVES = Symbol('bunavel:mcp.primitives');

export const DEFAULT_PATH = '/mcp';

/** The first revision of the stateless protocol (no `initialize`; a `_meta` envelope on every request). */
export const MODERN_VERSION = '2026-07-28';
export const MODERN_VERSIONS: readonly string[] = [MODERN_VERSION];
/** The `initialize`-era revisions a dual-era server negotiates, newest first. */
export const LEGACY_VERSIONS: readonly string[] = [
  '2025-11-25',
  '2025-06-18',
  '2025-03-26',
  '2024-11-05',
];
/** What a request without `MCP-Protocol-Version` speaks (the header arrived in 2025-06-18). */
export const DEFAULT_LEGACY_VERSION = '2025-03-26';

export const META = {
  protocolVersion: 'io.modelcontextprotocol/protocolVersion',
  clientInfo: 'io.modelcontextprotocol/clientInfo',
  clientCapabilities: 'io.modelcontextprotocol/clientCapabilities',
  logLevel: 'io.modelcontextprotocol/logLevel',
  serverInfo: 'io.modelcontextprotocol/serverInfo',
  subscriptionId: 'io.modelcontextprotocol/subscriptionId',
} as const;

export const DEFAULT_MAX_BODY_SIZE = 4 * 1024 * 1024;
export const DEFAULT_KEEP_ALIVE_MS = 15_000;
export const DEFAULT_MAX_SUBSCRIPTIONS = 1024;
export const DEFAULT_MAX_BATCH_SIZE = 32;
export const INTERNAL_ERROR_MESSAGE = 'Internal server error';

/**
 * The package's console fallback: stderr only, since stdout may carry the stdio protocol.
 * No debug(): without a logger of the app's own, debug lines are dropped.
 */
export const STDERR_LOGGER = {
  log: (message: string, ...rest: unknown[]) => console.error(message, ...rest),
  warn: (message: string, ...rest: unknown[]) => console.warn(message, ...rest),
  error: (message: string, ...rest: unknown[]) => console.error(message, ...rest),
};
