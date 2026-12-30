import { requirePeer } from '@bunavel/core/internal';
import type * as Sdk from '@hatchet-dev/typescript-sdk/v1';

/*
 * The Hatchet SDK, loaded as this package loads, so an app without it fails at startup naming
 * the fix. Each class below is exported as a value and a type.
 */
export const {
  ConcurrencyLimitStrategy,
  HatchetClient: SdkHatchet,
  IdempotencyCollisionError,
  NonRetryableError,
  Or,
  Priority,
  RetryAfterError,
  SleepCondition,
  UserEventCondition,
} = requirePeer(
  {
    feature: 'bunavel/hatchet',
    specifier: '@hatchet-dev/typescript-sdk/v1',
    install: ['@hatchet-dev/typescript-sdk'],
  },
  () => require('./sdk') as typeof import('./sdk'),
);

export type SdkHatchet = Sdk.HatchetClient;
export type IdempotencyCollisionError = Sdk.IdempotencyCollisionError;
export type NonRetryableError = Sdk.NonRetryableError;
export type RetryAfterError = Sdk.RetryAfterError;
export type Priority = Sdk.Priority;
export type ConcurrencyLimitStrategy = Sdk.ConcurrencyLimitStrategy;
