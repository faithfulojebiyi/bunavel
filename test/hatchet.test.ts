import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import {
  Bunavel,
  Controller,
  Injectable,
  Module,
  Post,
  Scope,
  inject,
  validationErrors,
  type Application,
  type Class,
} from 'bunavel';
import {
  Hatchet,
  HatchetModule,
  HatchetRegistry,
  HatchetTask,
  HatchetValidationError,
  NonRetryableError,
  defineTask,
  type HatchetModuleOptions,
} from 'bunavel/hatchet';
import { Orders, Payments, charge, quiet, unreachable } from './fixtures/hatchet-orders';

const apps: { close(): Promise<unknown> }[] = [];

afterEach(async () => {
  while (apps.length) await apps.pop()!.close();
});

async function create(options: HatchetModuleOptions, providers: Class[]): Promise<Application> {
  @Module({ imports: [HatchetModule.forRoot(options)], providers })
  class AppModule {}

  const app = await Bunavel.create(AppModule);

  apps.push(app);

  return app;
}

describe('collecting tasks', () => {
  const off = { ...unreachable, worker: false as const };

  test('lists the handlers, found by name whatever its case', async () => {
    const app = await create(off, [Payments, Orders]);

    await app.init();
    const registry = app.get(HatchetRegistry);

    expect(registry.list().map((t) => [t.task.name, t.durable, t.owner])).toEqual([
      ['charge', false, 'Orders.charge'],
      ['fulfil', true, 'Orders.fulfil'],
    ]);
    expect(registry.get('CHARGE')?.owner).toBe('Orders.charge');
    expect(registry.workerState).toBe('DISABLED');
    await expect(registry.ready()).rejects.toThrow('No Hatchet worker');
  });

  test('names that differ only in case are duplicates', async () => {
    class A {
      @HatchetTask({ name: 'sync' })
      run() {}
    }
    class B {
      @HatchetTask({ name: 'Sync' })
      run() {}
    }

    const app = await create(off, [A, B]);

    await expect(app.init()).rejects.toThrow('Duplicate Hatchet task name "Sync": A.run and B.run');
  });

  test('a handler on a request-scoped class fails boot', async () => {
    @Injectable({ scope: Scope.REQUEST })
    class PerRequest {
      @HatchetTask({ name: 'scoped' })
      run() {}
    }

    const app = await create(off, [PerRequest]);

    await expect(app.init()).rejects.toThrow('Hatchet task "scoped" is on PerRequest.run');
  });

  test('an overridden method replaces the inherited task', async () => {
    class Base {
      @HatchetTask({ name: 'base' })
      run() {}
    }
    class Child extends Base {
      @HatchetTask({ name: 'child' })
      override run() {}
    }

    const app = await create(off, [Child]);

    await app.init();
    expect(
      app
        .get(HatchetRegistry)
        .list()
        .map((t) => t.task.name),
    ).toEqual(['child']);
  });

  test('bad declarations throw where they are written', () => {
    expect(() => defineTask({ name: ' ' })).toThrow('`name` must be a non-empty string');
    expect(() => HatchetTask({ name: 'x', evictionPolicy: {} as never })).toThrow(
      'evictionPolicy is for @HatchetDurableTask',
    );
  });
});

describe('the client', () => {
  test('boot fails without a token', async () => {
    const before = process.env.HATCHET_CLIENT_TOKEN;

    delete process.env.HATCHET_CLIENT_TOKEN;

    try {
      const app = await create({ logger: quiet, worker: false }, []);

      await expect(app.init()).rejects.toThrow('API token is required');
    } finally {
      if (before !== undefined) process.env.HATCHET_CLIENT_TOKEN = before;
    }
  });

  test('an input that does not match is refused before anything is sent', async () => {
    const app = await create({ ...unreachable, worker: false }, []);
    const hatchet = app.get(Hatchet);
    const error = await hatchet.run(charge, { orderId: 1 as never, amount: 2 }).catch((e) => e);

    expect(error).toBeInstanceOf(HatchetValidationError);
    expect(error).toBeInstanceOf(NonRetryableError);
    expect(error).toMatchObject({ taskName: 'charge', kind: 'input' });
    expect(error.issues[0].path).toEqual(['orderId']);

    for (const attempt of [
      hatchet.runNoWait(charge, {} as never),
      hatchet.runMany(charge, [{ input: {} as never }]),
      hatchet.schedule(charge, new Date(), {} as never),
    ])
      await expect(attempt).rejects.toBeInstanceOf(HatchetValidationError);
  });
});

test('validationErrors() answers an invalid input with a 400', async () => {
  @Controller('orders')
  class OrdersController {
    private readonly hatchet = inject(Hatchet);

    @Post()
    create() {
      return this.hatchet.runNoWait(charge, { orderId: 1 as never, amount: 2 });
    }
  }

  @Module({
    imports: [HatchetModule.forRoot({ ...unreachable, worker: false })],
    controllers: [OrdersController],
  })
  class AppModule {}

  const app = await Bunavel.create(AppModule);

  apps.push(app);
  app.mapErrors(validationErrors());
  await app.init();
  expect((await app.handle('/orders', { method: 'POST' })).status).toBe(400);
});

describe('the worker, with Hatchet unreachable', () => {
  test('bootstrap does not wait, close() ends the retries, no signal listener is left', async () => {
    const listeners = () => ['SIGTERM', 'SIGINT'].map((s) => process.listenerCount(s));
    const before = listeners();
    const errors: string[] = [];
    const app = await create(
      { ...unreachable, logger: { ...quiet, error: (m) => void errors.push(m) } },
      [Payments, Orders],
    );

    await app.init();
    const registry = app.get(HatchetRegistry);
    const ready = registry.ready().catch((e: Error) => e.message);

    expect(registry.workerState).toBe('CONNECTING');

    while (errors.length === 0) await Bun.sleep(10);

    expect(listeners()).toEqual(before);
    const closing = performance.now();

    await app.close();
    expect(performance.now() - closing).toBeLessThan(1_000);
    expect(registry.workerState).toBe('CLOSED');
    expect(await ready).toBe('The app closed before the Hatchet worker was ready');
  });

  test('failOnError fails bootstrap when the first attempt fails', async () => {
    // The SDK retries a registration for 13 s: fail it at once.
    const { HatchetClient } = await import('@hatchet-dev/typescript-sdk/v1');
    const worker = spyOn(HatchetClient.prototype, 'worker').mockRejectedValue(
      new Error('no engine'),
    );

    try {
      const app = await create({ ...unreachable, worker: { failOnError: true } }, [
        Payments,
        Orders,
      ]);

      await expect(app.init()).rejects.toThrow('Hatchet worker failed to start: no engine');
    } finally {
      worker.mockRestore();
    }
  });

  test('a bad shutdownTimeout fails bootstrap', async () => {
    const app = await create({ ...unreachable, worker: { shutdownTimeout: -1 } }, [
      Payments,
      Orders,
    ]);

    await expect(app.init()).rejects.toThrow('worker.shutdownTimeout must be a number >= 0');
  });
});
