import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { SQL } from 'bun';
import { Bunavel, Module, inject, type Application } from 'bunavel';
import {
  Hatchet,
  HatchetModule,
  HatchetOnFailure,
  HatchetStep,
  HatchetTask,
  defineTask,
  defineWorkflow,
  type HatchetContext,
  type HatchetDurableContext,
  type HatchetModuleOptions,
  type TaskPayload,
} from 'bunavel/hatchet';
import { Outbox, OutboxModule, OutboxRelay, hatchetPublisher } from 'bunavel/outbox';
import { z } from 'zod';

// As test/hatchet-engine.test.ts, which fails without a token when TEST_REQUIRE_SERVICES is set.
const TOKEN = process.env.TEST_HATCHET_TOKEN;
const id = crypto.randomUUID().slice(0, 8);
const connection: HatchetModuleOptions = {
  token: TOKEN,
  host_port: process.env.TEST_HATCHET_HOST_PORT ?? 'localhost:7077',
  api_url: process.env.TEST_HATCHET_API_URL ?? 'http://localhost:8888',
  tls_config: { tls_strategy: 'none' },
  logger: { debug() {}, warn() {}, error() {} },
};

const importFile = defineWorkflow({
  name: `import-${id}`,
  input: z.object({ fileId: z.string(), broken: z.boolean().default(false) }),
  idempotency: { strategy: 'ttl', expression: 'input.fileId', ttlMs: 60_000 },
  steps: {
    cleanFile: { output: z.object({ rows: z.number() }) },
    pause: { parents: ['cleanFile'], durable: true },
    load: { parents: ['cleanFile', 'pause'], retries: 1, output: z.object({ loaded: z.number() }) },
  },
});
const doomed = defineTask({ name: `doomed-${id}`, input: z.object({ n: z.number() }) });
// Two tasks with the same key, triggered by the same event.
const twins = ['a', 'b'].map((twin) =>
  defineTask({
    name: `twin-${twin}-${id}`,
    input: z.object({ n: z.number() }),
    onEvents: [`twins-${id}`],
    idempotency: { strategy: 'ttl', expression: 'input.n', ttlMs: 60_000 },
  }),
);
const long = defineTask({ name: `long-${id}`, retries: 0, executionTimeout: '2m' });

const lines: string[] = [];

class Imports {
  @HatchetStep(importFile, 'cleanFile')
  clean({ fileId }: TaskPayload<typeof importFile>) {
    lines.push(`clean ${fileId}`);

    return { rows: 3 };
  }

  @HatchetStep(importFile, 'pause')
  async pause(_input: TaskPayload<typeof importFile>, ctx: HatchetDurableContext) {
    await ctx.sleepFor('1s');

    return { paused: true };
  }

  @HatchetStep(importFile, 'load')
  async load({ broken }: TaskPayload<typeof importFile>, ctx: HatchetContext) {
    if (broken) throw new Error(`no disk ${ctx.retryCount()}`);

    return { loaded: (await ctx.parentOutput<{ rows: number }>('cleanFile')).rows };
  }

  @HatchetOnFailure(importFile, { retries: 1 })
  giveUp({ fileId }: TaskPayload<typeof importFile>, ctx: HatchetContext) {
    if (ctx.retryCount() === 0) throw new Error('the failure handler is retried too');

    lines.push(`gave up ${fileId}: ${JSON.stringify(ctx.errors())}`);
  }

  @HatchetTask(twins[0]!)
  @HatchetTask(twins[1]!)
  twin(_input: unknown, ctx: HatchetContext) {
    lines.push(ctx.workflowName());
  }

  @HatchetTask(doomed)
  doomed() {
    throw new Error('doomed');
  }

  @HatchetOnFailure(doomed)
  undo({ n }: TaskPayload<typeof doomed>) {
    lines.push(`undo ${n}`);
  }
}

async function until(check: () => boolean, what: string, ms = 15_000) {
  const deadline = Date.now() + ms;

  while (!check()) {
    if (Date.now() > deadline)
      throw new Error(`timed out waiting for ${what}: ${JSON.stringify(lines)}`);

    await Bun.sleep(25);
  }
}

describe.skipIf(!TOKEN)('workflows against a Hatchet engine', () => {
  const sql = new SQL(':memory:');
  let app: Application;
  let hatchet: Hatchet;

  beforeAll(async () => {
    @Module({
      imports: [
        HatchetModule.forRoot({ ...connection, worker: { failOnError: true, name: `wf-${id}` } }),
        OutboxModule.forRoot({
          sql,
          relay: { enabled: false },
          publishers: { hatchet: hatchetPublisher({ tasks: { uploaded: importFile } }) },
        }),
      ],
      providers: [Imports],
    })
    class AppModule {}

    app = await Bunavel.create(AppModule);
    await app.init();
    hatchet = app.get(Hatchet);
  }, 30_000);

  afterAll(async () => {
    await app?.close();
    await sql.close();
  }, 30_000);

  test('run() resolves to the output of each step', async () => {
    expect(await hatchet.run(importFile, { fileId: 'ok' })).toEqual({
      cleanFile: { rows: 3 },
      pause: { paused: true },
      load: { loaded: 3 },
    });
    expect(await hatchet.runMany(importFile, [{ input: { fileId: 'many' } }])).toMatchObject([
      { load: { loaded: 3 } },
    ]);
  }, 30_000);

  test('the failure handler runs after the last retry, with the errors', async () => {
    await expect(hatchet.run(importFile, { fileId: 'bad', broken: true })).rejects.toThrow(
      'no disk 1',
    );
    await until(() => lines.some((l) => l.startsWith('gave up bad')), 'the failure handler');
    expect(lines.find((l) => l.startsWith('gave up bad'))).toContain('no disk 1');
  }, 30_000);

  test('a single task has one too', async () => {
    await expect(hatchet.run(doomed, { n: 4 })).rejects.toThrow('doomed');
    await until(() => lines.includes('undo 4'), 'the failure handler of the task');
  }, 30_000);

  test('an outbox message published twice runs its workflow once', async () => {
    const outbox = app.get(Outbox);
    const relay = app.get(OutboxRelay);

    await outbox.transaction((tx) =>
      outbox.add(tx, { topic: 'uploaded', payload: { fileId: 'sent' } }),
    );
    expect((await relay.runOnce()).published).toBe(1);
    // As after a relay crashed between publishing and marking the row.
    await sql`update bunavel_outbox_messages set status = 'pending', published_at = null`;
    expect((await relay.runOnce()).published).toBe(1);
    await until(() => lines.includes('clean sent'), 'the workflow');
    await Bun.sleep(500);
    expect(lines.filter((l) => l === 'clean sent')).toHaveLength(1);
  }, 30_000);

  test('an idempotency key is the task’s own', async () => {
    const names = twins.map((task) => task.name);
    const ran = () => lines.filter((l) => names.includes(l)).sort();

    await hatchet.push(`twins-${id}`, { n: 1 });
    await hatchet.push(`twins-${id}`, { n: 1 });
    await until(() => ran().length >= 2, 'both tasks');
    await Bun.sleep(500);
    expect(ran()).toEqual(names);
    await expect(hatchet.runNoWait(twins[0]!, { n: 1 })).rejects.toThrow('idempotency key');
  }, 30_000);

  test('a shutdown that can’t wait aborts the handler, and another worker runs the task', async () => {
    const start = async (label: string) => {
      class Long {
        private readonly hatchet = inject(Hatchet);

        @HatchetTask(long)
        async run(_input: unknown, ctx: HatchetContext) {
          lines.push(`${label} started`);

          if (label === 'second') return { by: label, retries: ctx.retryCount() };

          const { signal } = ctx.abortController;

          // Waiting for another run doesn't keep it from hearing the abort.
          void this.hatchet.run(long).catch(() => {});
          await new Promise((_, reject) =>
            signal.addEventListener('abort', () => {
              lines.push(`aborted: ${signal.reason.message}`);
              reject(signal.reason);
            }),
          );
        }
      }

      @Module({
        imports: [
          HatchetModule.forRoot({
            ...connection,
            worker: { failOnError: true, slots: 1, shutdownTimeout: 300, name: `${label}-${id}` },
          }),
        ],
        providers: [Long],
      })
      class LongModule {}

      const worker = await Bunavel.create(LongModule);

      await worker.init();

      return worker;
    };

    const first = await start('first');
    const run = await hatchet.runNoWait(long);

    await until(() => lines.includes('first started'), 'the first worker');
    const second = await start('second');
    const before = Date.now();

    await first.close();
    expect(Date.now() - before).toBeLessThan(3_000);
    expect(lines).toContain('aborted: The app is shutting down');
    // Hatchet counts the new attempt, though the task has no retries.
    expect(await run.result()).toEqual({ by: 'second', retries: 1 });
    await second.close();
  }, 90_000);
});
