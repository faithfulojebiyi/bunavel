import type { AuthInfo } from '../interfaces/auth-info.interface';
import { markInputRequired } from '../protocol/results';
import type {
  ClientCapabilities,
  InputRequests,
  InputRequiredResult,
} from '../interfaces/protocol.interface';
import { ErrorCode } from '../protocol/error-codes';
import { McpError, missingClientCapability } from '../protocol/mcp-error';
import type { RequestStateSigner, StateBinding } from '../utils/request-state';

/** Whether `caps` declares `capability`, e.g. `'elicitation'`, `'elicitation.url'`. */
export function hasCapability(caps: ClientCapabilities, capability: string): boolean {
  const [top, sub] = capability.split('.', 2) as [string, string | undefined];
  const value = (caps as Record<string, unknown>)[top];

  if (typeof value !== 'object' || value === null) return false;

  if (sub === undefined) return true;

  // A bare `elicitation: {}` (2025-06-18) means form mode.
  if (top === 'elicitation' && sub === 'form' && Object.keys(value).length === 0) return true;

  const declared = (value as Record<string, unknown>)[sub];

  return typeof declared === 'object' && declared !== null;
}

/** What an `inputRequired()` call needs to know about its request. */
export interface InputRequiredContext {
  name: string;
  era: 'modern' | 'legacy';
  protocolVersion: string;
  clientCapabilities: ClientCapabilities;
  signer: RequestStateSigner | undefined;
  binding: () => StateBinding;
}

/** The interim `input_required` result: see McpExecutionContext.inputRequired(). */
export function inputRequiredResult(
  ctx: InputRequiredContext,
  request: { inputRequests?: InputRequests; state?: unknown },
): InputRequiredResult {
  if (ctx.era !== 'modern')
    throw new McpError(
      ErrorCode.InternalError,
      `${ctx.name} needs more input from the client, which needs protocol revision 2026-07-28 or later (this request is ${ctx.protocolVersion})`,
    );

  const { inputRequests, state } = request;

  if (inputRequests === undefined && state === undefined)
    throw new TypeError('inputRequired(): give inputRequests, state, or both');

  const missing: Record<string, unknown> = {};
  const has = (capability: string) => hasCapability(ctx.clientCapabilities, capability);

  for (const input of Object.values(inputRequests ?? {})) {
    if (input.method === 'elicitation/create') {
      const mode = input.params.mode === 'url' ? 'url' : 'form';

      if (!has(`elicitation.${mode}`))
        missing.elicitation = { ...(missing.elicitation as object), [mode]: {} };
    } else if (input.method === 'sampling/createMessage') {
      if (!has('sampling')) missing.sampling = {};
    } else if (input.method === 'roots/list' && !has('roots')) {
      missing.roots = {};
    }
  }

  if (Object.keys(missing).length > 0) throw missingClientCapability(missing);

  return markInputRequired({
    resultType: 'input_required',
    ...(inputRequests !== undefined && { inputRequests }),
    ...(state !== undefined && { requestState: signState(ctx, state) }),
  });
}

function signState(ctx: InputRequiredContext, state: unknown): string {
  if (ctx.signer) return ctx.signer.sign(state, ctx.binding());

  if (typeof state === 'string') return state;

  throw new Error(
    "inputRequired({ state }): set the module's requestStateSecret to send structured state (or pass a string you protect yourself)",
  );
}

/** The verified state a client echoed back: see McpExecutionContext.requestState(). */
export function verifiedState(ctx: InputRequiredContext, raw: unknown): unknown {
  if (raw === undefined) return undefined;

  if (!ctx.signer)
    throw new Error(
      "McpExecutionContext.requestState(): set the module's requestStateSecret to read request state",
    );

  if (typeof raw !== 'string') throw new McpError(ErrorCode.InvalidParams, 'Invalid requestState');

  const out = ctx.signer.verify(raw, ctx.binding());

  if (!out.ok) throw new McpError(ErrorCode.InvalidParams, `Invalid requestState: ${out.reason}`);

  return out.value;
}

/**
 * What request state is bound to: the method and primitive (or URI), and the principal. With a
 * token that is its client and subject, else the user's id, else the token itself: a client's
 * users never share a principal, so one can't replay state issued to another.
 */
export function stateBinding(
  method: string,
  target: string,
  auth: AuthInfo | undefined,
  user: unknown,
): StateBinding {
  const sub = auth?.extra?.sub;
  const rawId = (user as { id?: unknown } | null | undefined)?.id;
  const userId = rawId === undefined || rawId === null ? undefined : String(rawId);

  return {
    target: `${method} ${target}`,
    principal: auth ? tokenPrincipal(auth, sub, userId) : userId,
  };
}

function tokenPrincipal(auth: AuthInfo, sub: unknown, userId: string | undefined): string {
  if (typeof sub === 'string' && sub !== '') return JSON.stringify([auth.clientId, 'sub', sub]);

  if (userId !== undefined) return JSON.stringify([auth.clientId, 'user', userId]);

  const digest = new Bun.CryptoHasher('sha256').update(auth.token).digest('hex');

  return JSON.stringify([auth.clientId, 'token', digest]);
}
