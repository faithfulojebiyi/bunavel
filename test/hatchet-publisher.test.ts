import { afterEach, describe, expect, test } from 'bun:test';
import { SQL } from 'bun';
import { Bunavel, Module } from 'bunavel';
import { Hatchet, HatchetModule, IdempotencyCollisionError, defineWorkflow } from 'bunavel/hatchet';
import { HatchetRecorder } from 'bunavel/hatchet/testing';
import { Outbox, OutboxModule, OutboxRelay, hatchetPublisher } from 'bunavel/outbox';
import { z } from 'zod';
import { quiet, unreachable } from './fixtures/hatchet-orders';

const apps: { close(): Promise<unknown> }[] = [];

afterEach(async () => {
  while (apps.length) await apps.pop()!.close();
});

const importFile = defineWorkflow({
  name: 'import-file',
  input: z.object({ fileId: z.string() }),
  steps: { load: {} },
});

describe('hatchetPublisher', () => {
  test('pushes the topic and payload with the message id; a non-object is dead-lettered', async () => {
    const sql = new SQL(':memory:');

    @Module({
      imports: [
        HatchetModule.forRoot({ ...unreachable, worker: false }),
        OutboxModule.forRoot({
          sql,
          logger: quiet,
          relay: { enabled: false },
          publishers: { hatchet: hatchetPublisher() },
        }),
      ],
    })
    class AppModule {}

    const app = await Bunavel.create(AppModule);

    apps.push(app, sql);
    await app.init();
    const pushed: unknown[] = [];

    app.get(Hatchet).push = async (...args) => void pushed.push(args);
    const outbox = app.get(Outbox);
    const [id] = await outbox.transaction((tx) =>
      outbox.add(tx, { topic: 'order:placed', payload: { orderId: 'o1' } }),
    );

    await outbox.transaction((tx) => outbox.add(tx, { topic: 'order:placed', payload: 'o2' }));
    const result = await app.get(OutboxRelay).runOnce();

    expect(pushed).toEqual([
      ['order:placed', { orderId: 'o1' }, { additionalMetadata: { outbox_message_id: id } }],
    ]);
    expect(result).toMatchObject({ claimed: 2, published: 1, deadLettered: 1 });
  });
});

describe('hatchetPublisher({ tasks })', () => {
  async function relay(runNoWait: (...args: any[]) => Promise<never>) {
    const sql = new SQL(':memory:');

    @Module({
      imports: [
        HatchetModule.forRoot({ ...unreachable, worker: false }),
        OutboxModule.forRoot({
          sql,
          logger: quiet,
          relay: { enabled: false },
          publishers: { hatchet: hatchetPublisher({ tasks: { 'file.uploaded': importFile } }) },
        }),
      ],
    })
    class AppModule {}

    const app = await Bunavel.create(AppModule);

    apps.push(app, sql);
    await app.init();
    const hatchet = app.get(Hatchet);
    const pushed: string[] = [];
    const outbox = app.get(Outbox);

    hatchet.push = async (key) => void pushed.push(key);
    hatchet.runNoWait = runNoWait;

    const send = async (topic: string, payload: unknown) => {
      const [id] = await outbox.transaction((tx) => outbox.add(tx, { topic, payload }));

      return { id, result: await app.get(OutboxRelay).runOnce() };
    };

    return { send, pushed };
  }

  test('runs the topic’s workflow, and pushes other topics as events', async () => {
    const runs: unknown[] = [];
    const { send, pushed } = await relay(async (...args) => runs.push(args) as never);
    const { id } = await send('file.uploaded', { fileId: 'f1' });

    await send('toString', {});
    expect(runs).toEqual([
      [importFile, { fileId: 'f1' }, { additionalMetadata: { outbox_message_id: id } }],
    ]);
    expect(pushed).toEqual(['toString']);
  });

  test('a run Hatchet already has counts as published; another error is tried again', async () => {
    const collision = await relay(async () => {
      throw new IdempotencyCollisionError('run-1');
    });
    const away = await relay(async () => {
      throw new Error('unavailable');
    });

    expect((await collision.send('file.uploaded', { fileId: 'f1' })).result).toMatchObject({
      published: 1,
    });
    expect((await away.send('file.uploaded', { fileId: 'f1' })).result).toMatchObject({
      published: 0,
      deadLettered: 0,
    });
  });

  test('a payload that isn’t the workflow’s input is dead-lettered', async () => {
    const recorder = new HatchetRecorder();
    const { send } = await relay((...args) => recorder.runNoWait(...(args as [any, any])) as never);

    expect((await send('file.uploaded', { file: 1 })).result).toMatchObject({ deadLettered: 1 });
  });
});
