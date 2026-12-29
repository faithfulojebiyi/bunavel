import type {
  ClientCapabilities,
  Implementation,
  LoggingLevel,
} from '../interfaces/protocol.interface';
import { META, MODERN_VERSION } from '../mcp.constants';
import { isPlainObject } from './jsonrpc';

export interface EnvelopeIssue {
  key: string;
  problem: string;
}

export interface Envelope {
  protocolVersion: string;
  clientCapabilities: ClientCapabilities;
  clientInfo: Implementation | undefined;
  logLevel: LoggingLevel | undefined;
}

export const LOG_LEVELS: readonly LoggingLevel[] = [
  'debug',
  'info',
  'notice',
  'warning',
  'error',
  'critical',
  'alert',
  'emergency',
];

const REQUIRED = [META.protocolVersion, META.clientCapabilities] as const;

function typeName(value: unknown): string {
  if (value === null) return 'null';

  if (Array.isArray(value)) return 'array';

  return typeof value;
}

const expected = (what: string, value: unknown) =>
  `Invalid input: expected ${what}, received ${typeName(value)}`;

/** Whether the message claims the 2026-07-28 envelope: its `_meta` names a protocol version key. */
export function hasEnvelopeClaim(meta: unknown): boolean {
  return isPlainObject(meta) && META.protocolVersion in meta;
}

/**
 * Checks a request's `_meta` as a 2026-07-28 envelope: missing required keys first, then
 * the values of the keys present. Empty when valid.
 */
export function validateEnvelope(meta: Record<string, unknown>): EnvelopeIssue[] {
  const issues: EnvelopeIssue[] = [];

  for (const key of REQUIRED) if (!(key in meta)) issues.push({ key, problem: 'missing' });

  const version = meta[META.protocolVersion];

  if (META.protocolVersion in meta && typeof version !== 'string')
    issues.push({ key: META.protocolVersion, problem: expected('string', version) });

  const caps = meta[META.clientCapabilities];

  if (META.clientCapabilities in meta && !isPlainObject(caps))
    issues.push({ key: META.clientCapabilities, problem: expected('object', caps) });

  const info = meta[META.clientInfo];

  if (info !== undefined) {
    if (!isPlainObject(info))
      issues.push({ key: META.clientInfo, problem: expected('object', info) });
    else
      for (const field of ['name', 'version'] as const)
        if (typeof info[field] !== 'string')
          issues.push({
            key: `${META.clientInfo}.${field}`,
            problem: expected('string', info[field]),
          });
  }

  const level = meta[META.logLevel];

  if (level !== undefined && !LOG_LEVELS.includes(level as LoggingLevel))
    issues.push({
      key: META.logLevel,
      problem: `Invalid option: expected one of ${LOG_LEVELS.map((l) => `"${l}"`).join('|')}`,
    });

  return issues;
}

export function envelopeMessage(issue: EnvelopeIssue): string {
  return `Invalid _meta envelope for protocol revision ${MODERN_VERSION}: ${issue.key}: ${issue.problem}`;
}

/** The envelope of a `_meta` that validated. */
export function readEnvelope(meta: Record<string, unknown>): Envelope {
  return {
    protocolVersion: meta[META.protocolVersion] as string,
    clientCapabilities: meta[META.clientCapabilities] as ClientCapabilities,
    clientInfo: meta[META.clientInfo] as Implementation | undefined,
    logLevel: meta[META.logLevel] as LoggingLevel | undefined,
  };
}

/** Whether a revision is of the stateless era (2026-07-28 or later). */
export function isModernVersion(version: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(version) && version >= MODERN_VERSION;
}
