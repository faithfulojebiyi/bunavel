import type { ClientConfig } from '@hatchet-dev/typescript-sdk/clients/hatchet-client';
import type { HatchetLogger } from './hatchet-logger.interface';
import type { HatchetWorkerOptions } from './hatchet-worker-options.interface';

/**
 * The SDK's client config (`token`, `host_port`, `tls_config`, `namespace`...). What is left out
 * is read from the `HATCHET_CLIENT_*` variables, and the addresses from the token.
 */
export interface HatchetModuleOptions extends Omit<Partial<ClientConfig>, 'logger'> {
  /**
   * The worker that runs this app's tasks. It starts at bootstrap when the app has any.
   * `false` starts none: an app that only triggers tasks, or imports modules that declare them.
   */
  worker?: HatchetWorkerOptions | false;
  logger?: HatchetLogger;
}
