import type { Token } from '@bunavel/core';

/** Resolves a provider for a channel's `bind()`: undefined when the app has none. */
export type ChannelResolver = <T>(token: Token<T>) => T | undefined;
