import { afterEach, describe, expect, test } from 'bun:test';
import { Controller, Module, Post, Test, inject } from 'bunavel';
import {
  Hatchet,
  HatchetModule,
  HatchetRegistry,
  HatchetRunFailedError,
  HatchetValidationError,
  defineTask,
} from 'bunavel/hatchet';
import { HatchetRecorder, runHatchetTask } from 'bunavel/hatchet/testing';
import { Orders, Payments, charge, fulfil, quiet } from './fixtures/hatchet-orders';

const apps: { close(): Promise<unknown> }[] = [];

afterEach(async () => {
  while (apps.length) await apps.pop()!.close();
});

test('an app with a HatchetRecorder starts and serves, connecting to nothing', async () => {
  @Controller('orders')
  class OrdersController {
    private readonly hatchet = inject(Hatchet);

    @Post()
    async create() {
      await this.hatchet.push('order:placed', { id: 1 }, { additionalMetadata: { from: 'test' } });

      return this.hatchet.run(charge, { orderId: 'o1', amount: 2 });
    }
  }

  // Tasks, and no `worker: false`: without the recorder, a worker would start.
  @Module({
    imports: [HatchetModule.forRoot({ logger: quiet })],
    controllers: [OrdersController],
    providers: [Payments, Orders],
  })
  class AppModule {}

  const hatchet = new HatchetRecorder().answer(charge, () => ({ receipt: 'r1' }));
  const app = await Test.createTestingModule(AppModule)
    .overrideProvider(Hatchet)
    .useValue(hatchet)
    .compile();

  apps.push(app);
  await app.init();
  expect(app.get(HatchetRegistry).workerState).toBe('DISABLED');
  const response = await app.handle('/orders', { method: 'POST' });

  expect(await response.json()).toEqual({ receipt: 'r1' });
  expect(hatchet.runs).toEqual([{ task: 'charge', input: { orderId: 'o1', amount: 2 } }]);
  expect(hatchet.events).toEqual([
    { key: 'order:placed', payload: { id: 1 }, options: { additionalMetadata: { from: 'test' } } },
  ]);
  // @ts-expect-error: not the task's output
  hatchet.answer(charge, () => ({ nope: 1 }));
  await expect(hatchet.run(charge, { orderId: 'o1', amount: 2 })).rejects.toThrow('receipt');
});

describe('bunavel/hatchet/testing', () => {
  async function testApp(hatchet = new HatchetRecorder()) {
    @Module({ imports: [HatchetModule.forRoot()], providers: [Payments, Orders] })
    class AppModule {}

    const app = await Test.createTestingModule(AppModule)
      .overrideProvider(Hatchet)
      .useValue(hatchet)
      .compile();

    apps.push(app);

    return { app, hatchet };
  }

  test('runs a handler with its services and the parsed input', async () => {
    const { app } = await testApp();

    expect(await runHatchetTask(app, charge, { orderId: 'o1', amount: '3' })).toEqual({
      receipt: 'o1:3.00',
    });
    await expect(runHatchetTask(app, charge, {} as never)).rejects.toBeInstanceOf(
      HatchetValidationError,
    );
    await expect(runHatchetTask(app, defineTask({ name: 'nope' }), {})).rejects.toThrow(
      'No handler for Hatchet task "nope". The app has: charge, fulfil',
    );
  });

  test('a durable task: child runs are recorded, sleeps return at once, events are given', async () => {
    const { app, hatchet } = await testApp();
    const waits: unknown[] = [];

    hatchet.answer(charge, ({ orderId }) => ({ receipt: `r-${orderId}` }));
    const result = await runHatchetTask(
      app,
      fulfil,
      { orderId: 'o1' },
      { events: { 'order:approved': { by: 'ada' } }, onWait: (w) => waits.push(w) },
    );

    expect(result).toEqual({ receipt: 'r-o1', by: 'ada' });
    expect(hatchet.runs).toEqual([{ task: 'charge', input: { orderId: 'o1', amount: 5 } }]);
    expect(waits).toEqual([
      { kind: 'sleep', value: '24h' },
      { kind: 'event', value: 'order:approved' },
    ]);
  });

  test('an answer that throws fails the run; a missing event says so', async () => {
    const { app, hatchet } = await testApp();

    await expect(runHatchetTask(app, fulfil, { orderId: 'o1' }, {})).rejects.toThrow(); // charge has no answer: its result is undefined
    hatchet.answer(charge, () => ({ receipt: 'r' }));
    await expect(runHatchetTask(app, fulfil, { orderId: 'o1' })).rejects.toThrow(
      'no event "order:approved"',
    );
    hatchet.answer(charge, () => {
      throw new Error('declined');
    });
    await expect(runHatchetTask(app, fulfil, { orderId: 'o1' })).rejects.toBeInstanceOf(
      HatchetRunFailedError,
    );
  });
});
