import type { InterceptorNext } from '@bunavel/core';
import { createFilterSelector, isThenable, nextOf } from '@bunavel/core/internal';
import { ForbiddenException, ServiceUnavailableException } from '@bunavel/http';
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

function throwAbort(error: unknown, ctx: McpExecutionContext): never {
  if (error instanceof DOMException && ctx._call?.isAbortReason(error) === true)
    throw new ServiceUnavailableException('The operation was aborted', { cause: error });

  throw error;
}

/**
 * One function per primitive, built at boot, in the order HTTP routes use: guards →
 * interceptors → argument validation → method. Stages it doesn't use are absent; with none, it is the method call.
 * An error goes to the first filter whose @Catch() matches; what the filter returns is the
 * primitive's value, unless it is an Error, which is thrown on.
 */
export function compilePrimitive(input: CompilePrimitiveInput): McpStep {
  const { guards, interceptors, filters } = input;
  const method = input.call;
  // Arguments are validated last, right before the method, as route pipes run.
  let run: McpStep = (ctx) => (ctx._prepare ? ctx._prepare().then(() => method(ctx)) : method(ctx));

  if (guards.length > 0 || interceptors.length > 0) {
    // A checkpoint before the method: a call aborted while a stage ran stops here.
    const call = run;

    run = (ctx) => {
      ctx.throwIfAborted();

      return call(ctx);
    };
  }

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

  if (filters.length === 0) return run;

  const select = createFilterSelector(filters);

  const handle = (error: unknown, ctx: McpExecutionContext): unknown => {
    const entry = select(error);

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
