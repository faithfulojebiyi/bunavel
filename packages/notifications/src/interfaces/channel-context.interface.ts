import type { ChannelBuildContext } from './channel-build-context.interface';

/**
 * What a channel's `send()` gets besides the message. Its `signal` also aborts when a queue
 * worker closes; in a direct send it is the same attempt's signal `build()` had.
 */
export interface ChannelContext extends ChannelBuildContext {
  /** 1 for the first attempt; a queued job's retries count up. */
  readonly attempt: number;
  /** Whether a queue worker is delivering it. */
  readonly queued: boolean;
}
