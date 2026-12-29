import type { AuthInfo } from '../interfaces/auth-info.interface';

/** The longest delay setTimeout takes; longer waits are re-armed. */
const MAX_DELAY = 2 ** 31 - 1;

/** Runs `onExpire` when `authInfo`'s token expires; nothing without a token. Call the result to cancel. */
export function onTokenExpiry(authInfo: AuthInfo | undefined, onExpire: () => void): () => void {
  if (!authInfo) return () => {};

  let timer: ReturnType<typeof setTimeout> | undefined;

  const arm = () => {
    const ms = authInfo.expiresAt * 1000 - Date.now();

    if (ms <= 0) return onExpire();

    timer = setTimeout(arm, Math.min(ms, MAX_DELAY));
    timer.unref?.();
  };

  arm();

  return () => clearTimeout(timer);
}
