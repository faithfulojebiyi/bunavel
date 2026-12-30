import { InjectionToken } from '@bunavel/core';
import type { HatchetModuleOptions } from './interfaces/hatchet-module-options.interface';

export const HATCHET_OPTIONS = new InjectionToken<HatchetModuleOptions>('HATCHET_OPTIONS');

export const TASKS = Symbol.for('bunavel:hatchet-tasks');

/** setTimeout clamps delays above this (and Infinity) to ~1 ms. */
export const MAX_TIMER_MS = 2 ** 31 - 1;

export const DEFAULT_SHUTDOWN_TIMEOUT_MS = 30_000;

/** What handlers get to clean up after a shutdown aborted them, at most. */
export const ABORT_GRACE_MS = 5_000;

/** Delay before the worker registers again after a failure: doubles from MIN to MAX. */
export const RETRY_MIN_MS = 1_000;
export const RETRY_MAX_MS = 30_000;
