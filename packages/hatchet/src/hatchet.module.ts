import { Module, type DynamicModule, type ModuleImport, type Token } from '@bunavel/core';
import { Hatchet } from './hatchet.client';
import { HATCHET_OPTIONS } from './hatchet.constants';
import { HatchetRegistry } from './hatchet.registry';
import type { Awaitable } from './hatchet.types';
import type { HatchetModuleOptions } from './interfaces/hatchet-module-options.interface';

const exports = [Hatchet, HatchetRegistry, HATCHET_OPTIONS];

/**
 * Hatchet for the whole app: `inject(Hatchet)` anywhere to trigger tasks, and a worker that
 * runs the methods decorated with `@HatchetTask`, `@HatchetDurableTask`, `@HatchetStep` and
 * `@HatchetOnFailure`.
 */
@Module({})
export class HatchetModule {
  static forRoot(options: HatchetModuleOptions = {}): DynamicModule {
    return {
      module: HatchetModule,
      global: true,
      providers: [{ provide: HATCHET_OPTIONS, useValue: options }, Hatchet, HatchetRegistry],
      exports,
    };
  }

  static forRootAsync(options: {
    imports?: ModuleImport[];
    inject?: Token[];
    useFactory: (...deps: never[]) => Awaitable<HatchetModuleOptions>;
  }): DynamicModule {
    return {
      module: HatchetModule,
      global: true,
      imports: options.imports ?? [],
      providers: [
        { provide: HATCHET_OPTIONS, useFactory: options.useFactory, inject: options.inject ?? [] },
        Hatchet,
        HatchetRegistry,
      ],
      exports,
    };
  }
}
