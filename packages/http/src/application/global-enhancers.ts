import { HeldScopes } from '../http/compiler/held-scopes';
import type { Context } from '../http/context';
import type { ErrorMapper } from '../http/error-mapping/error-mapper.interface';
import type { ApplicationConfig } from './application-config';
import { stopThenIdle } from './application-helpers';

/**
 * The HTTP app's global guards, interceptors, filters and error mappers, for packages that
 * run their own handlers outside the route table (GraphQL resolvers). A framework global,
 * like `WsServer`: the app attaches its configuration when it is created, and the arrays
 * are live, so enhancers added before `listen()` are seen.
 * @internal
 */
export class GlobalEnhancers {
  private config: ApplicationConfig | undefined;
  private resolveMappers: (() => readonly ErrorMapper[]) | undefined;
  private shutdownTimeoutOf: (() => number) | undefined;
  private contextHeld: HeldScopes | undefined;

  /** @internal Called by the Application. */
  attach(config: ApplicationConfig, mappers: () => readonly ErrorMapper[]): void {
    this.config = config;
    this.resolveMappers = mappers;
  }

  get guards(): readonly unknown[] {
    return this.config?.globalGuards ?? [];
  }

  get interceptors(): readonly unknown[] {
    return this.config?.globalInterceptors ?? [];
  }

  get filters(): readonly unknown[] {
    return this.config?.globalFilters ?? [];
  }

  /** @internal Called by the ApplicationContext: where its shutdownTimeout is read. */
  useShutdownTimeout(read: () => number): void {
    this.shutdownTimeoutOf = read;
  }

  /** The app's (or application context's) shutdownTimeout: how long close() waits for work. */
  get shutdownTimeout(): number {
    return this.shutdownTimeoutOf?.() ?? 10_000;
  }

  /**
   * @internal Called by the ApplicationContext's close(): waits for the scopes its held work
   * keeps (at most `timeout`), then ends them. An Application ends its own.
   */
  drainContextHeld(timeout: number): Promise<void> | undefined {
    return this.contextHeld && !this.config
      ? stopThenIdle(undefined, this.contextHeld, timeout)
      : undefined;
  }

  /** The app's default for @CancelOnDisconnect(). */
  get cancelOnDisconnect(): boolean {
    return this.config?.cancelOnDisconnect ?? false;
  }

  /** The app's request scopes waiting for work an abort left running. */
  get held(): HeldScopes {
    // Without an Application (an application context): scopes still wait, within its shutdownTimeout.
    return this.config?.held ?? (this.contextHeld ??= new HeldScopes(() => this.shutdownTimeout));
  }

  /** The error mappers routes use: the app's, then modules', then the defaults kept. */
  mappers(): readonly ErrorMapper[] {
    return this.resolveMappers?.() ?? [];
  }

  /** Reports an error nothing handled, through the app's `onUnhandledError`. */
  onUnhandled(error: unknown, ctx: Context): void {
    if (this.config) this.config.onUnhandled(error, ctx);
    else console.error('[bunavel] Unhandled error:', error);
  }
}
