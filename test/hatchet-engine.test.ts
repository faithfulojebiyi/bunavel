import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { SQL } from 'bun';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Bunavel, Module, inject, type Application } from 'bunavel';
import {
  Hatchet,
  HatchetDurableTask,
  HatchetModule,
  HatchetRegistry,
  HatchetRunFailedError,
  HatchetTask,
  defineTask,
  type HatchetContext,
  type HatchetDurableContext,
  type HatchetModuleOptions,
  type TaskPayload,
} from 'bunavel/hatchet';
import { Outbox, OutboxModule, OutboxRelay, hatchetPublisher } from 'bunavel/outbox';
import { z } from 'zod';

// Against a real engine without TLS (the hatchet-lite image): TEST_HATCHET_TOKEN is an API token
// of its tenant, TEST_HATCHET_HOST_PORT its gRPC address and TEST_HATCHET_API_URL its API.
const TOKEN = process.env.TEST_HATCHET_TOKEN;
const HOST_PORT = process.env.TEST_HATCHET_HOST_PORT ?? 'localhost:7077';
const API_URL = process.env.TEST_HATCHET_API_URL ?? 'http://localhost:8888';

if (process.env.TEST_REQUIRE_SERVICES && !TOKEN)
  throw new Error('TEST_HATCHET_TOKEN is required when TEST_REQUIRE_SERVICES is set');

// Names of this run only: tasks stay registered in the engine.
const id = crypto.randomUUID().slice(0, 8);
const connection: HatchetModuleOptions = {
  token: TOKEN,
  host_port: HOST_PORT,
  api_url: API_URL,
  tls_config: { tls_strategy: 'none' },
  logger: { debug() {}, warn() {}, error() {} },
};

const double = defineTask({
  name: `double-${id}`,
  input: z.object({ n: z.number(), at: z.coerce.date().optional() }),
  output: z.object({ n: z.number(), parsed: z.boolean() }),
});
const sum = defineTask({ name: `sum-${id}`, input: z.object({ upTo: z.number() }) });
const flaky = defineTask({ name: `flaky-${id}`, retries: 2 });
const broken = defineTask({ name: `broken-${id}` });
const compensated = defineTask({ name: `compensated-${id}` });
const approval = defineTask({ name: `approval-${id}`, input: z.object({ orderId: z.string() }) });
const placed = defineTask({
  name: `placed-${id}`,
  input: z.object({ orderId: z.string() }),
  onEvents: [`order:placed-${id}`],
  idempotency: {
    strategy: 'ttl',
    expression: 'additional_metadata.outbox_message_id',
    ttlMs: 60_000,
  },
});
const slow = defineTask({ name: `slow-${id}` });

class Log {
  readonly lines: string[] = [];
}

class Jobs {
  private readonly log = inject(Log);
  private readonly hatchet = inject(Hatchet);

  @HatchetTask(double)
  double({ n, at }: TaskPayload<typeof double>) {
    this.log.lines.push(`double ${n}`);

    return { n: n * 2, parsed: at === undefined || at instanceof Date };
  }

  @HatchetDurableTask(sum)
  async sum({ upTo }: TaskPayload<typeof sum>) {
    const results = await Promise.all(
      Array.from({ length: upTo }, (_, i) => this.hatchet.run(double, { n: i + 1 })),
    );

    return { total: results.reduce((a, r) => a + r.n, 0) };
  }

  @HatchetTask(flaky)
  flaky(_input: unknown, ctx: HatchetContext) {
    if (ctx.retryCount() < 1) throw new Error('first try');

    return { attempts: ctx.retryCount() + 1 };
  }

  @HatchetTask(broken)
  broken() {
    throw new Error('always broken');
  }

  @HatchetDurableTask(compensated)
  async compensated() {
    try {
      await this.hatchet.run(broken);
    } catch (error) {
      if (error instanceof HatchetRunFailedError) return { compensated: error.errors };

      throw error;
    }
  }

  @HatchetDurableTask(approval)
  async approval({ orderId }: TaskPayload<typeof approval>, ctx: HatchetDurableContext) {
    await ctx.sleepFor('1s');
    this.log.lines.push(`waiting ${orderId}`);
    await ctx.waitForEvent(`approved-${id}`, `input.orderId == '${orderId}'`);

    return { approved: orderId };
  }

  @HatchetTask(placed)
  placed({ orderId }: TaskPayload<typeof placed>) {
    this.log.lines.push(`placed ${orderId}`);
  }

  @HatchetTask(slow)
  async slow() {
    this.log.lines.push('slow start');
    await Bun.sleep(1_000);
    this.log.lines.push('slow end');

    return { done: true };
  }
}

async function until(check: () => boolean, what: string) {
  const deadline = Date.now() + 15_000;

  while (!check()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);

    await Bun.sleep(25);
  }
}

describe.skipIf(!TOKEN)('against a Hatchet engine', () => {
  const sql = new SQL(':memory:');
  let app: Application;
  let hatchet: Hatchet;
  let lines: string[];

  beforeAll(async () => {
    @Module({
      imports: [
        HatchetModule.forRoot({ ...connection, worker: { failOnError: true, name: `it-${id}` } }),
        OutboxModule.forRoot({
          sql,
          relay: { enabled: false },
          publishers: { hatchet: hatchetPublisher() },
        }),
      ],
      providers: [Log, Jobs],
    })
    class AppModule {}

    app = await Bunavel.create(AppModule);
    await app.init();
    hatchet = app.get(Hatchet);
    lines = app.get(Log).lines;
  }, 30_000);

  afterAll(async () => {
    await app?.close();
    await sql.close();
  }, 30_000);

  test('failOnError: the worker is registered once the app is up', () => {
    expect(app.get(HatchetRegistry).workerState).toBe('ACTIVE');
  });

  test('run() and runMany() resolve to the output; the handler gets the parsed input', async () => {
    expect(await hatchet.run(double, { n: 2, at: '2026-01-01' })).toEqual({ n: 4, parsed: true });
    expect(await hatchet.runMany(double, [{ input: { n: 5 } }, { input: { n: 6 } }])).toEqual([
      { n: 10, parsed: true },
      { n: 12, parsed: true },
    ]);
  }, 20_000);

  test('runNoWait() gives the id, then the result', async () => {
    const run = await hatchet.runNoWait(double, { n: 7 });

    expect(run.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(await run.result()).toEqual({ n: 14, parsed: true });
  }, 20_000);

  test('a durable task runs others as its children', async () => {
    expect(await hatchet.run(sum, { upTo: 3 })).toEqual({ total: 12 });
  }, 20_000);

  test('a task is retried; one that keeps failing rejects with an Error', async () => {
    expect(await hatchet.run(flaky)).toEqual({ attempts: 2 });
    const error = (await hatchet.run(broken).catch((e) => e)) as HatchetRunFailedError;

    expect(error).toBeInstanceOf(HatchetRunFailedError);
    expect(error.errors).toEqual(['always broken']);
  }, 20_000);

  test('inside a durable task, a failed child is a HatchetRunFailedError too', async () => {
    expect(await hatchet.run(compensated)).toEqual({ compensated: ['always broken'] });
  }, 20_000);

  test('an invalid input that skipped the client fails on the worker', async () => {
    const error = await hatchet.client.run(double.name, { n: 'x' }).then(
      () => undefined,
      (e: unknown) => String(e),
    );

    expect(error).toContain('expected number, received string');
  }, 20_000);

  test('a durable task sleeps, then waits for its event', async () => {
    const run = await hatchet.runNoWait(approval, { orderId: 'o1' });

    await until(() => lines.includes('waiting o1'), 'the durable sleep');
    // The wait is registered just after: push until it is.
    const push = () => void hatchet.push(`approved-${id}`, { orderId: 'o1' });
    const pushing = setInterval(push, 250);
    const result = await run.result().finally(() => clearInterval(pushing));

    expect(result).toEqual({ approved: 'o1' });
  }, 30_000);

  test('an outbox message published twice runs an idempotent task once', async () => {
    const outbox = app.get(Outbox);
    const relay = app.get(OutboxRelay);

    await outbox.transaction((tx) =>
      outbox.add(tx, { topic: `order:placed-${id}`, payload: { orderId: 'first' } }),
    );
    expect((await relay.runOnce()).published).toBe(1);
    await until(() => lines.includes('placed first'), 'the first delivery');
    // As after a relay crashed between publishing and marking the row.
    await sql`update bunavel_outbox_messages set status = 'pending', published_at = null`;
    expect((await relay.runOnce()).published).toBe(1);
    await outbox.transaction((tx) =>
      outbox.add(tx, { topic: `order:placed-${id}`, payload: { orderId: 'second' } }),
    );
    await relay.runOnce();
    await until(() => lines.includes('placed second'), 'the second message');
    await Bun.sleep(500);
    expect(lines.filter((l) => l === 'placed first')).toHaveLength(1);
  }, 30_000);

  test('close() lets a running task finish', async () => {
    await hatchet.runNoWait(slow);
    await until(() => lines.includes('slow start'), 'the slow task');
    await app.close();
    expect(lines).toContain('slow end');
  }, 30_000);

  const runFixture = async (file: string) => {
    const child = Bun.spawn([process.execPath, file], {
      env: {
        ...process.env,
        HATCHET_CLIENT_TOKEN: TOKEN,
        HATCHET_CLIENT_HOST_PORT: HOST_PORT,
        HATCHET_CLIENT_API_URL: API_URL,
      },
      stdout: 'pipe',
      stderr: 'pipe',
      timeout: 15_000,
      killSignal: 'SIGKILL',
    });
    const [out, err, code] = await Promise.all([
      child.stdout.text(),
      child.stderr.text(),
      child.exited,
    ]);

    return { out, err, code };
  };

  const fixture = join(import.meta.dir, 'fixtures/hatchet-exit.ts');
  const output = '{"pong":true}\n{"child":{"pong":true}}\nclosed\n';

  test('the process ends by itself after close(), also when a handler waited for a child', async () => {
    expect(await runFixture(fixture)).toEqual({ out: output, err: '', code: 0 });
  }, 30_000);

  test('a bundled app gets tasks on a machine without the SDK', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'bunavel-hatchet-'));

    try {
      const built = await Bun.build({ entrypoints: [fixture], target: 'bun', outdir: dir });
      const file = built.outputs[0]!.path;
      const code = await Bun.file(file).text();
      // The bundle names the SDK's folder on this machine, where its heartbeat thread's file is.
      const elsewhere = code.replaceAll(/__dirname = "[^"]+"/g, '__dirname = "/nowhere"');

      expect(elsewhere).not.toBe(code);
      await Bun.write(file, elsewhere);
      const result = await runFixture(file);

      expect(result).toMatchObject({ out: output, code: 0 });
      expect(result.err).toContain('sending heartbeats from the main thread');
    } finally {
      await rm(dir, { recursive: true });
    }
  }, 40_000);
});
