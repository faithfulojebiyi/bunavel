import type { Context } from '@bunavel/http';
import type { AuthInfo } from './auth-info.interface';
import type { ClientCapabilities, Implementation } from './protocol.interface';

/** The protocol era of a request: `modern` is 2026-07-28, `legacy` the `initialize` revisions. */
export type McpEra = 'modern' | 'legacy';
export type McpTransport = 'http' | 'stdio';

/** What one request is served for: what `filter` and `instructions` receive. */
export interface McpServing {
  era: McpEra;
  transport: McpTransport;
  /** The protocol revision of the request, e.g. `2026-07-28`. */
  protocolVersion: string;
  /** The verified token, with the `auth` option (HTTP only). */
  authInfo?: AuthInfo;
  /** The request's HTTP Context (HTTP only): `user`, `headers`, `state`, what middleware set. */
  http?: Context;
  /** What the client declared on this request (2026-07-28) or in `initialize`. */
  clientCapabilities: ClientCapabilities;
  clientInfo?: Implementation;
}
