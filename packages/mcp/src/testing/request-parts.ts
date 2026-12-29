import type { JsonObject } from '../interfaces/protocol.interface';
import { META } from '../mcp.constants';
import { encodeHeaderValue } from '../utils/param-headers';
import type { McpTestClientOptions } from './mcp-test-types';

/** Per tool, the `x-mcp-header` arguments `tools/list` advertised. */
export type ToolHeaders = Map<string, Array<{ name: string; path: string[] }>>;

/** The standard headers of a request (2026-07-28): version, method, name, `Mcp-Param-*`. */
export function requestHeaders(
  modern: boolean,
  protocolVersion: string,
  method: string,
  params: JsonObject,
  toolHeaders: ToolHeaders,
): Record<string, string> {
  const headers: Record<string, string> = { 'mcp-protocol-version': protocolVersion };

  if (!modern) return method === 'initialize' ? {} : headers;

  headers['mcp-method'] = method;

  const name =
    method === 'resources/read'
      ? params.uri
      : method === 'tools/call' || method === 'prompts/get'
        ? params.name
        : undefined;

  if (typeof name === 'string') headers['mcp-name'] = encodeHeaderValue(name);

  if (method === 'tools/call' && typeof params.name === 'string') {
    const args = (params.arguments ?? {}) as Record<string, unknown>;

    for (const { name: header, path } of toolHeaders.get(params.name) ?? []) {
      const value = path.reduce<unknown>(
        (node, key) =>
          typeof node === 'object' && node !== null && Object.hasOwn(node, key)
            ? (node as Record<string, unknown>)[key]
            : undefined,
        args,
      );

      if (value !== undefined && value !== null)
        headers[`mcp-param-${header.toLowerCase()}`] = encodeHeaderValue(String(value));
    }
  }

  return headers;
}

/** `params` with its `_meta`: the 2026-07-28 envelope, and the progress token if asked. */
export function withEnvelope(
  modern: boolean,
  protocolVersion: string,
  options: McpTestClientOptions,
  params: JsonObject,
  progressToken?: string | number,
): JsonObject {
  const meta: JsonObject = { ...(params._meta as JsonObject | undefined) };

  if (progressToken !== undefined) meta.progressToken = progressToken;

  if (modern) {
    meta[META.protocolVersion] = protocolVersion;
    meta[META.clientCapabilities] = options.capabilities ?? {};
    meta[META.clientInfo] = options.clientInfo ?? { name: 'bunavel-test', version: '0.0.0' };

    if (options.logLevel) meta[META.logLevel] = options.logLevel;
  }

  return Object.keys(meta).length > 0 ? { ...params, _meta: meta } : params;
}
