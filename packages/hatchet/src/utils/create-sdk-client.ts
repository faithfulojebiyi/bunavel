import type { HatchetModuleOptions } from '../interfaces/hatchet-module-options.interface';
import { SdkHatchet } from './peers';
import { consoleLogger, sdkLogger } from './sdk-logger';

/** A client of the SDK's from the module's options. Throws if there is no token. */
export function createSdkClient(options: HatchetModuleOptions): SdkHatchet {
  const { worker: _worker, logger = consoleLogger, ...config } = options;

  return new SdkHatchet({ ...config, logger: sdkLogger(logger) });
}
