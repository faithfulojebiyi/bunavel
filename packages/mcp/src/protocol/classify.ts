import { trimBlank as trim } from '../utils/trim-blank';
import type { JsonRpcNotification, JsonRpcRequest } from '../interfaces/protocol.interface';
import { META } from '../mcp.constants';
import { decodeHeaderValue } from '../utils/param-headers';
import { envelopeMessage, hasEnvelopeClaim, isModernVersion, validateEnvelope } from './envelope';
import { ErrorCode } from './error-codes';
import { isNotification, isPlainObject, isRequest, isResponse, metaOf } from './jsonrpc';

/** The headers the ladder reads, OWS-trimmed. */
export interface McpHeaders {
  protocolVersion: string | undefined;
  method: string | undefined;
  name: string | undefined;
}

export interface Rejection {
  kind: 'reject';
  status: number;
  code: number;
  message: string;
  data?: unknown;
}

export interface ModernRoute {
  kind: 'modern';
  message: JsonRpcRequest | JsonRpcNotification;
  isRequest: boolean;
  /** The revision the message claims; undefined for an envelope-less notification under a modern header. */
  revision: string | undefined;
}

export interface LegacyRoute {
  kind: 'legacy';
  reason: 'batch' | 'response' | 'initialize' | 'no-claim' | 'notification';
  requestedVersion?: string;
}

export type Classification = Rejection | ModernRoute | LegacyRoute;

export function readMcpHeaders(headers: Headers): McpHeaders {
  return {
    protocolVersion: trim(headers.get('mcp-protocol-version')),
    method: trim(headers.get('mcp-method')),
    name: trim(headers.get('mcp-name')),
  };
}

export function reject(status: number, code: number, message: string, data?: unknown): Rejection {
  return { kind: 'reject', status, code, message, ...(data !== undefined && { data }) };
}

function mismatch(header: string, body: string): Rejection {
  return reject(
    400,
    ErrorCode.HeaderMismatch,
    `Bad Request: the request headers and body disagree: ${body}`,
    {
      mismatch: { header, body },
    },
  );
}

/** The params field `Mcp-Name` mirrors, per method. */
const NAME_SOURCE: Readonly<Record<string, 'name' | 'uri'>> = {
  'tools/call': 'name',
  'prompts/get': 'name',
  'resources/read': 'uri',
};

function classifyBatch(body: unknown[]): Classification {
  if (body.length === 0)
    return reject(400, ErrorCode.InvalidRequest, 'Bad Request: empty JSON-RPC batch');

  for (const element of body) {
    if (hasEnvelopeClaim(metaOf(isPlainObject(element) ? element.params : undefined)))
      return reject(
        400,
        ErrorCode.InvalidRequest,
        'Bad Request: JSON-RPC batches may not contain requests for protocol revision 2026-07-28 or later',
      );

    if (!isRequest(element) && !isNotification(element) && !isResponse(element))
      return reject(
        400,
        ErrorCode.InvalidRequest,
        'Bad Request: JSON-RPC batch contains an invalid message',
      );
  }

  return { kind: 'legacy', reason: 'batch' };
}

function hasValidModernClaim(meta: Record<string, unknown> | undefined): boolean {
  if (!meta || !hasEnvelopeClaim(meta)) return false;

  const version = meta[META.protocolVersion];

  return (
    typeof version === 'string' && isModernVersion(version) && validateEnvelope(meta).length === 0
  );
}

function classifyRequest(headers: McpHeaders, body: JsonRpcRequest): Classification {
  const meta = metaOf(body.params);
  const headerVersion = headers.protocolVersion;
  const headerModern = headerVersion !== undefined && isModernVersion(headerVersion);

  if (body.method === 'initialize' && !hasValidModernClaim(meta)) {
    if (headerModern)
      return mismatch(
        headerVersion,
        'an initialize request (legacy handshake) was sent with a modern MCP-Protocol-Version header',
      );

    const requested = body.params?.protocolVersion;

    return {
      kind: 'legacy',
      reason: 'initialize',
      ...(typeof requested === 'string' && { requestedVersion: requested }),
    };
  }

  if (hasEnvelopeClaim(meta)) {
    const issue = validateEnvelope(meta!)[0];

    if (issue)
      return reject(400, ErrorCode.InvalidParams, envelopeMessage(issue), { envelope: issue });

    const claimed = meta![META.protocolVersion] as string;

    if (headerVersion !== undefined && headerVersion !== claimed)
      return mismatch(
        headerVersion,
        `the body envelope names protocol version ${claimed} but the MCP-Protocol-Version header names ${headerVersion}`,
      );

    if (headers.method !== undefined && headers.method !== body.method)
      return mismatch(
        headers.method,
        `the body names method ${body.method} but the Mcp-Method header names ${headers.method}`,
      );

    return { kind: 'modern', message: body, isRequest: true, revision: claimed };
  }

  if (headerModern) {
    const missing =
      meta === undefined
        ? ['_meta']
        : validateEnvelope(meta)
            .filter((i) => i.problem === 'missing')
            .map((i) => i.key);
    const keys = missing.length > 0 ? missing : [META.protocolVersion];

    return reject(
      400,
      ErrorCode.InvalidParams,
      `Invalid params: the MCP-Protocol-Version header names protocol revision ${headerVersion}, but the request is missing the required per-request envelope key(s): ${keys.join(', ')}`,
      { envelope: { missing: keys } },
    );
  }

  return {
    kind: 'legacy',
    reason: 'no-claim',
    ...(headerVersion !== undefined && { requestedVersion: headerVersion }),
  };
}

function classifyNotification(headers: McpHeaders, body: JsonRpcNotification): Classification {
  const meta = metaOf(body.params);
  const headerVersion = headers.protocolVersion;
  const methodMismatch = () =>
    headers.method !== undefined && headers.method !== body.method
      ? mismatch(
          headers.method,
          `the notification body names method ${body.method} but the Mcp-Method header names ${headers.method}`,
        )
      : undefined;

  if (hasEnvelopeClaim(meta)) {
    const claimed = meta![META.protocolVersion];

    if (typeof claimed !== 'string') {
      const issue = validateEnvelope(meta!).find((i) => i.key === META.protocolVersion) ?? {
        key: META.protocolVersion,
        problem: 'expected a protocol version string',
      };

      return reject(400, ErrorCode.InvalidParams, envelopeMessage(issue), { envelope: issue });
    }

    if (headerVersion !== undefined && headerVersion !== claimed)
      return mismatch(
        headerVersion,
        `the notification envelope names protocol version ${claimed} but the MCP-Protocol-Version header names ${headerVersion}`,
      );

    if (isModernVersion(claimed)) {
      const bad = methodMismatch();

      if (bad) return bad;
    }

    return { kind: 'modern', message: body, isRequest: false, revision: claimed };
  }

  if (headerVersion !== undefined && isModernVersion(headerVersion))
    return (
      methodMismatch() ?? {
        kind: 'modern',
        message: body,
        isRequest: false,
        revision: headerVersion,
      }
    );

  return {
    kind: 'legacy',
    reason: 'notification',
    ...(headerVersion !== undefined && { requestedVersion: headerVersion }),
  };
}

/**
 * Sorts a parsed POST body into the era that serves it, or the error that answers it: a
 * 2026-07-28 request claims the era with its `_meta` envelope, and the headers must agree
 * with the body. Everything else (initialize, envelope-less requests, batches) is 2025-era.
 */
export function classify(headers: McpHeaders, body: unknown): Classification {
  if (Array.isArray(body)) return classifyBatch(body);

  if (isResponse(body)) return { kind: 'legacy', reason: 'response' };

  if (isRequest(body)) return classifyRequest(headers, body);

  if (isNotification(body)) return classifyNotification(headers, body);

  return reject(
    400,
    ErrorCode.InvalidRequest,
    'Bad Request: the request body is not a valid JSON-RPC message',
  );
}

/** The standard headers a 2026-07-28 request must carry, matching its body. */
export function checkStandardHeaders(
  headers: McpHeaders,
  route: ModernRoute,
): Rejection | undefined {
  if (!route.isRequest) return undefined;

  const { method, params } = route.message;

  if (headers.protocolVersion === undefined)
    return mismatch(
      '(missing)',
      `the body envelope names protocol version ${route.revision} but the required MCP-Protocol-Version header is absent`,
    );

  if (headers.method === undefined)
    return mismatch(
      '(missing)',
      `the body names method ${method} but the required Mcp-Method header is absent`,
    );

  const field = Object.hasOwn(NAME_SOURCE, method) ? NAME_SOURCE[method]! : undefined;

  if (field === undefined) return undefined;

  const raw = params?.[field];
  const value = typeof raw === 'string' ? raw : undefined;

  if (headers.name === undefined)
    return value === undefined
      ? undefined
      : mismatch(
          '(missing)',
          `the body carries params.${field}="${value}" but the required Mcp-Name header is absent`,
        );

  const decoded = decodeHeaderValue(headers.name);

  if (decoded === undefined)
    return mismatch(headers.name, 'the Mcp-Name header carries an invalid Base64 sentinel value');

  if (value !== undefined && decoded !== value)
    return mismatch(
      headers.name,
      `the body carries params.${field}="${value}" but the Mcp-Name header names "${decoded}"`,
    );

  return undefined;
}
