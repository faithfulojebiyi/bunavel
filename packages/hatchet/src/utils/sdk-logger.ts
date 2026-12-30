import type { ClientConfig } from '@hatchet-dev/typescript-sdk/clients/hatchet-client';
import type { HatchetLogger } from '../interfaces/hatchet-logger.interface';

/** The SDK's logger factory over the app's logger. `level` is the SDK's `log_level`. */
export function sdkLogger(logger: HatchetLogger): ClientConfig['logger'] {
  const levels = ['DEBUG', 'INFO', 'WARN', 'ERROR', 'OFF'];

  return (context, level = 'INFO') => {
    const min = levels.indexOf(level);
    const on = (at: string) => levels.indexOf(at) >= min;
    const line = (message: string) => `Hatchet ${context}: ${message}`;

    const info = (message: string) => {
      if (on('INFO')) logger.debug(line(message));
    };

    return {
      debug: (message) => {
        if (on('DEBUG')) logger.debug(line(message));
      },
      info,
      green: info,
      warn: (message, error) => {
        if (on('WARN')) logger.warn(line(message), error);
      },
      error: (message, error) => {
        if (on('ERROR')) logger.error(line(message), error);
      },
      util: (_key, message) => info(message),
    };
  };
}

export const consoleLogger: HatchetLogger = {
  debug() {},
  warn: (message, error) =>
    error === undefined ? console.warn(message) : console.warn(message, error),
  error: (message, error) =>
    error === undefined ? console.error(message) : console.error(message, error),
};
