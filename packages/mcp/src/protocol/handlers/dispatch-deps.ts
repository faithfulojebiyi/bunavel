import { runInCall } from '@bunavel/core/internal';
import type { McpExecutionContext } from '../../execution/mcp-execution-context';
import type { CacheHint, JsonObject } from '../../interfaces/protocol.interface';
import type { McpEntry } from '../../registry/mcp-entries';
import { type PreparedSchema, runSchema } from '../../utils/prepare-schema';
import { ErrorCode } from '../error-codes';
import type { HttpMapper } from '../map-error';
import { McpError } from '../mcp-error';

/** What the method handlers share. @internal */
export interface DispatchDeps {
  map: HttpMapper;
  report: (error: unknown) => void;
}

/** Runs a primitive's pipeline in its call (currentCall(), callSignal() reach it). */
export async function runEntry(entry: McpEntry, ctx: McpExecutionContext): Promise<unknown> {
  return runInCall(ctx, (c) => entry.step(c));
}

/** A required string param, or InvalidParams. */
export function stringParam(params: JsonObject, key: string): string {
  const value = params[key];

  if (typeof value !== 'string')
    throw new McpError(ErrorCode.InvalidParams, `Invalid params: ${key} must be a string`);

  return value;
}

/** An optional object param, or InvalidParams. */
export function objectParam(params: JsonObject, key: string): JsonObject | undefined {
  const value = params[key];

  if (value === undefined || value === null) return undefined;

  if (typeof value !== 'object' || Array.isArray(value))
    throw new McpError(ErrorCode.InvalidParams, `Invalid params: ${key} must be an object`);

  return value as JsonObject;
}

/** Hidden on a result: the cache hint `resources/read` falls back to. */
export const CACHE_HINT = Symbol('bunavel:mcp.cacheHint');

/** A shallow copy of `result` carrying `hint`: the method's own object may be frozen or shared. */
export function withCacheHint<T extends object>(result: T, hint: CacheHint | undefined): T {
  if (!hint) return result;

  const copy = { ...result };

  Object.defineProperty(copy, CACHE_HINT, { value: hint, enumerable: false });

  return copy;
}

/**
 * Has `ctx` validate its arguments against `schema` inside the pipeline (after guards), as
 * InvalidParams with `message(issues)` when they fail.
 */
export function validateInPipeline(
  ctx: McpExecutionContext,
  schema: PreparedSchema | undefined,
  message: (issues: string) => string,
): void {
  if (!schema) return;

  let parsed: { value: unknown } | undefined;

  // An interceptor calling next() again doesn't parse the parsed input; input it replaced, or
  // input that failed before, is validated again.
  ctx._prepare = async () => {
    if (parsed && ctx.input === parsed.value) return;

    const result = await runSchema(schema, ctx.input);

    if (!result.ok) throw new McpError(ErrorCode.InvalidParams, message(result.message));

    parsed = { value: result.value };
    (ctx as { input: unknown }).input = result.value;
  };
}
