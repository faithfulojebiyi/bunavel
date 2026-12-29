import {
  type CallEnd,
  httpDetails,
  type ObservedCall,
  readableHeaders,
} from '@bunavel/core/internal';
import { quote } from '../format/json-text';
import type { ResolvedAccessLog } from '../interfaces/resolved-logger-options.interface';
import type { Logger } from '../logger';
import { LEVELS } from '../logger.constants';

type HttpConfig = NonNullable<ResolvedAccessLog['http']>;

/** The keys an HTTP access line writes itself. */
const LINE_KEYS = [
  'method',
  'path',
  'route',
  'status',
  'durationMs',
  'bytes',
  'userAgent',
] as const;

type LineKey = (typeof LINE_KEYS)[number];

/** The response's Content-Length, when it has one (Bun sets it only when sending, mostly). */
function bytesOf(result: CallEnd): number | undefined {
  if (result.bytes !== undefined) return result.bytes;

  // Never a file body's headers: reading them would turn a slice's 206 into a 200 (its size
  // isn't known here then, Bun sets it when sending).
  const res = result.response;
  const length = res ? readableHeaders(res)?.get('content-length') : undefined;

  if (!length) return undefined;

  // A malformed header (not a number) is left out rather than written as null.
  const n = Number(length);

  return Number.isFinite(n) ? n : undefined;
}

/**
 * One line per HTTP request: `GET /users/7 200 1.23ms` with method, path, route template,
 * status and duration (5xx at error, 4xx at warn). It runs on every request, so with a JSON
 * destination the line is written straight from these values (all plain strings and
 * numbers), without a record or a sanitizing pass.
 */
export class HttpAccessLog {
  /** Route templates, quoted for JSON once each. */
  private readonly routes = new Map<string, string>();
  /** Which of the line's keys allowFields lets through: see kept(). */
  private shown: Record<LineKey, boolean> | undefined;
  private clashes: boolean | undefined;

  constructor(
    private readonly logger: Logger,
    private readonly config: HttpConfig,
  ) {}

  /**
   * Whether the logger's base fields use a key the line writes itself (`path`, `status`...):
   * the direct path can't merge them, so such lines take the record path, which keeps the
   * base field as `_path`. Decided once.
   */
  private baseClashes(): boolean {
    return (this.clashes ??= Object.keys(this.logger.fields()).some((k) =>
      (LINE_KEYS as readonly string[]).includes(k),
    ));
  }

  /** Which of the line's keys `allowFields` lets through (all, without one). Decided once. */
  private kept(): Record<LineKey, boolean> {
    if (this.shown) return this.shown;

    const s = this.logger.core.sanitizer;
    const shown = {} as Record<LineKey, boolean>;

    for (const key of LINE_KEYS) shown[key] = s.allowsField(key);

    return (this.shown = shown);
  }

  private quotedRoute(route: string): string {
    let q = this.routes.get(route);

    if (q === undefined) {
      q = quote(route);

      if (this.routes.size < 10_000) this.routes.set(route, q);
    }

    return q;
  }

  end(call: ObservedCall, result: CallEnd): void {
    const { logger, config } = this;
    const status = result.status ?? (result.error !== undefined ? 500 : 200);
    const level = status >= 500 ? LEVELS.error : status >= 400 ? LEVELS.warn : config.level;

    if (logger.core.levelValue > level) return;

    const details = httpDetails(call);
    const path = details ? details.path : call.name;

    if (config.skip(path)) return;

    const a = call.attributes;
    const method = typeof a['http.request.method'] === 'string' ? a['http.request.method'] : '';
    const route = typeof a['http.route'] === 'string' ? a['http.route'] : undefined;
    const showRoute = route !== undefined && route !== path;
    // Formatted once: number to string is not free.
    const duration = String(Math.round(call.durationNs / 1e4) / 100);
    const bytes = config.bytes ? bytesOf(result) : undefined;
    const userAgent = config.userAgent ? details?.userAgent : undefined;
    const err = status >= 500 ? call.error : undefined;
    const k = this.kept();
    // A path allowFields leaves out stays out of the message too: the route template (code,
    // not the client's text) stands in for it, or nothing when no route matched.
    const msgPath = k.path ? path : route;
    const msg =
      msgPath === undefined
        ? `${method} ${status} ${duration}ms`
        : `${method} ${msgPath} ${status} ${duration}ms`;

    if (err === undefined && !this.baseClashes() && logger.core.direct(level, call)) {
      // No record and no sanitizer here: the path and user agent (the client's own text) are
      // cut and redacted as a record's would be (a token in a path, credentials in a UA).
      const cleanPath = k.path ? logger.core.clean(path) : undefined;
      const qPath = cleanPath === undefined ? undefined : quote(cleanPath);
      let fields = logger.fieldsJson();

      if (k.method) fields += `,"method":"${method}"`;

      if (qPath !== undefined) fields += `,"path":${qPath}`;

      if (showRoute && k.route) fields += `,"route":${this.quotedRoute(route)}`;

      if (k.status) fields += `,"status":${status}`;

      if (k.durationMs) fields += `,"durationMs":${duration}`;

      if (bytes !== undefined && k.bytes) fields += `,"bytes":${bytes}`;

      if (userAgent && k.userAgent) fields += `,"userAgent":${quote(logger.core.clean(userAgent))}`;

      let qMsg: string;

      // The route template in place of the path: cut and redacted as a record's message is.
      if (cleanPath === undefined) qMsg = quote(logger.core.clean(msg));
      else {
        const cleanMsg =
          cleanPath === path ? msg : `${method} ${cleanPath} ${status} ${duration}ms`;

        // The path needed no escaping, so neither does the message (made of it and numbers).
        qMsg = qPath!.length === cleanPath.length + 2 ? `"${cleanMsg}"` : quote(cleanMsg);
      }

      logger.core.writeDirect(level, logger.quotedContext(), qMsg, fields, call);

      return;
    }

    const fields: Record<string, unknown> = { method, path };

    if (showRoute) fields.route = route;

    fields.status = status;
    fields.durationMs = Number(duration);

    if (bytes !== undefined) fields.bytes = bytes;

    if (userAgent) fields.userAgent = userAgent;

    logger.write(level, { msg, err, fields }, call);
  }
}
