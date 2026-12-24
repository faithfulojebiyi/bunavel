/** @internal The part of `@bunavel/events`' EventEmitter events are forwarded to (an optional peer). */
export interface EventEmitterLike {
  emit(event: string, payload?: unknown): boolean;
}
