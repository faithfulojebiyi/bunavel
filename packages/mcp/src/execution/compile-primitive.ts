import type { InterceptorNext } from '@bunavel/core';
import { createFilterSelector, isThenable, nextOf } from '@bunavel/core/internal';
import { ForbiddenException, ServiceUnavailableException } from '@bunavel/http';
import { serverClosing } from '../protocol/mcp-error';
import { causedByAbort, SERVER_CLOSING } from '../utils/settled-within';
import type { McpExecutionContext } from './mcp-execution-context';

export interface McpGuard {
  canActivate(ctx: McpExecutionContext): boolean | Promise<boolean>;
}
export interface McpInterceptor {
  intercept(ctx: McpExecutionContext, next: InterceptorNext): unknown;
}
export interface McpExceptionFilter {
  catch(error: unknown, ctx: McpExecutionContext): unknown;
}

export type McpStep = (ctx: McpExecutionContext) => unknown;

export interface CompilePrimitiveInput {
  /** Calls the method with `(ctx.input, ctx)`. */
  call: McpStep;
  guards: McpGuard[];
  interceptors: McpInterceptor[];
  /** Most specific first: method → class → global. */
  filters: McpExceptionFilter[];
  /** Reports an error a call raised after it was aborted (nobody awaits it any more). */
  onLate: (error: unknown, ctx: McpExecutionContext) => void;
  /** @CancelOnDisconnect(): the outermost interceptor's next() rejects when the client leaves. */
  cancelOnDisconnect: boolean;
}

function runGuards(
  guards: McpGuard[],
  start: number,
  ctx: McpExecutionContext,
  next: McpStep,
): unknown {
  for (let i = start; i < guards.length; i++) {
    ctx.throwIfAborted();
    const result = guards[i]!.canActivate(ctx);

    // Any thenable is awaited: as a value it would be truthy and let the call through.
    if (isThenable(result)) {
      return Promise.resolve(result).then((ok) => {
        if (!ok) throw new ForbiddenException();

        return runGuards(guards, i + 1, ctx, next);
      });
    }

    if (!result) throw new ForbiddenException();
  }

  return next(ctx);
}

/**
 * Whether `error` is the call's own cancellation (a client's cancel or disconnect, the
 * server's close), or caused by it: no exception filter sees that and no result stands in for
 * it. Any other error, even from a cancelled call, is a real failure and goes to the filters
 * and the log as usual. An interceptor's own aborted `next({ signal })` attempt doesn't
 * cancel the call: its error reaches the filters.
 */
const cancellation = (error: unknown, ctx: McpExecutionContext) =>
  ctx._baseSignal.aborted && causedByAbort(error, ctx._baseSignal.reason);

/** A cancellation, as answered: the server's close is always `serverClosing()`. */
function cancelledError(error: unknown, ctx: McpExecutionContext): unknown {
  return ctx._baseSignal.reason === SERVER_CLOSING ? serverClosing() : error;
}

function throwAbort(error: unknown, ctx: McpExecutionContext): never {
  if (cancellation(error, ctx)) throw error;

  if (error instanceof DOMException && ctx._call?.isAbortReason(error) === true)
    throw new ServiceUnavailableException('The operation was aborted', { cause: error });

  throw error;
}

/**
 * One function per primitive, built at boot, in the order HTTP routes use: guards →
 * interceptors → argument validation → method. Stages it doesn't use are absent; abort
 * checkpoints before validation, the method and each interceptor are always there.
 * An error goes to the first filter whose @Catch() matches; what the filter returns is the
 * primitive's value, unless it is an Error, which is thrown on.
 */
export function compilePrimitive(input: CompilePrimitiveInput): McpStep {
  const { guards, interceptors, filters } = input;
  const method = input.call;

  // Arguments are validated last, right before the method, as route pipes run. A checkpoint
  // before each: a call cancelled while anything ran before it (the `filter`, a guard, an
  // interceptor, async validation) stops here, so a cancelled call never reaches its method.
  const checked: McpStep = (ctx) => {
    ctx.throwIfAborted();

    return method(ctx);
  };

  let run: McpStep = (ctx) => {
    ctx.throwIfAborted();

    return ctx._prepare ? ctx._prepare().then(() => checked(ctx)) : checked(ctx);
  };

  for (let i = interceptors.length - 1; i >= 0; i--) {
    const interceptor = interceptors[i]!;
    const inner = run;
    const watchClient = i === 0 && input.cancelOnDisconnect;

    run = (ctx) => {
      ctx.throwIfAborted();

      return interceptor.intercept(ctx, nextOf(ctx, inner, watchClient, input.onLate));
    };
  }

  if (guards.length > 0) {
    const inner = run;

    run = (ctx) => runGuards(guards, 0, ctx, inner);
  }

  if (interceptors.length > 0) {
    const inner = run;

    run = (ctx) => {
      try {
        const out = inner(ctx);

        return isThenable(out)
          ? Promise.resolve(out).catch((e: unknown) => throwAbort(e, ctx))
          : out;
      } catch (error) {
        return throwAbort(error, ctx);
      }
    };
  }

  const select = filters.length > 0 ? createFilterSelector(filters) : undefined;

  const handle = (error: unknown, ctx: McpExecutionContext): unknown => {
    if (cancellation(error, ctx)) throw cancelledError(error, ctx);

    const entry = select?.(error);

    if (!entry) throw error;

    const settle = (value: unknown) => {
      if (value instanceof Error) throw value;

      // An HTTP filter's Response is no primitive's answer: the original failure stands.
      if (value instanceof Response) throw error;

      return value;
    };

    const out = entry.filter.catch(error, ctx);

    return isThenable(out) ? Promise.resolve(out).then(settle) : settle(out);
  };

  const pipeline = run;

  return (ctx) => {
    try {
      const out = pipeline(ctx);

      return isThenable(out) ? Promise.resolve(out).catch((e: unknown) => handle(e, ctx)) : out;
    } catch (error) {
      return handle(error, ctx);
    }
  };
}
