import { bindEnhancer, type Class, type ModuleRef } from '@bunavel/core/internal';
import type { McpExceptionFilter, McpGuard, McpInterceptor } from './compile-primitive';
import type { McpExecutionContext } from './mcp-execution-context';

type Enhancer<T> = Class<T> | T;

// A request-scoped enhancer class becomes a stand-in that forwards to the request's instance.

export const bindGuards = (mod: ModuleRef, items: readonly unknown[]): McpGuard[] =>
  items.map((item) =>
    bindEnhancer<McpGuard, McpExecutionContext>(mod, item as Enhancer<McpGuard>, (get) => ({
      canActivate: (ctx) => get(ctx).canActivate(ctx),
    })),
  );

export const bindInterceptors = (mod: ModuleRef, items: readonly unknown[]): McpInterceptor[] =>
  items.map((item) =>
    bindEnhancer<McpInterceptor, McpExecutionContext>(
      mod,
      item as Enhancer<McpInterceptor>,
      (get) => ({
        intercept: (ctx, next) => get(ctx).intercept(ctx, next),
      }),
    ),
  );

export const bindFilters = (mod: ModuleRef, items: readonly unknown[]): McpExceptionFilter[] =>
  items.map((item) =>
    bindEnhancer<McpExceptionFilter, McpExecutionContext>(
      mod,
      item as Enhancer<McpExceptionFilter>,
      (get, cls) => ({
        catch: (error, ctx) => get(ctx).catch(error, ctx),
        // Filter selection reads @Catch() types from the instance's constructor.
        constructor: cls,
      }),
    ),
  );
