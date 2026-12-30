import { afterEach, describe, expect, test } from 'bun:test';
import { Bunavel, Module, inject, type Application, type Class } from 'bunavel';
import {
  HatchetModule,
  HatchetOnFailure,
  HatchetRegistry,
  HatchetStep,
  HatchetTask,
  defineTask,
  defineWorkflow,
  type HatchetContext,
  type HatchetDurableContext,
  type HatchetModuleOptions,
  type TaskPayload,
} from 'bunavel/hatchet';
import {
  HatchetRecorder,
  runHatchetOnFailure,
  runHatchetStep,
  runHatchetTask,
} from 'bunavel/hatchet/testing';
import { z } from 'zod';

const quiet = { debug() {}, warn() {}, error() {} };
const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
const off: HatchetModuleOptions = {
  token: `${part({ alg: 'none' })}.${part({ sub: crypto.randomUUID() })}.x`,
  host_port: '127.0.0.1:1',
  api_url: 'http://127.0.0.1:1',
  tls_config: { tls_strategy: 'none' },
  logger: quiet,
  worker: false,
};

const importFile = defineWorkflow({
  name: 'import-file',
  input: z.object({ fileId: z.string() }),
  steps: {
    clean: { output: z.object({ rows: z.coerce.number() }), retries: 3 },
    approve: { parents: ['clean'], durable: true },
    load: { parents: ['clean', 'approve'], output: z.object({ loaded: z.number() }) },
  },
});
const charge = defineTask({ name: 'charge', input: z.object({ orderId: z.string() }) });

class Failures {
  readonly seen: unknown[] = [];
}

class CleanStep {
  @HatchetStep(importFile, 'clean')
  clean({ fileId }: TaskPayload<typeof importFile>, _ctx: HatchetContext) {
    return { rows: fileId.length };
  }
}

class LoadSteps {
  private readonly failures = inject(Failures);

  @HatchetStep(importFile, 'approve')
  async approve(_input: TaskPayload<typeof importFile>, ctx: HatchetDurableContext) {
    return { by: await ctx.waitForEvent('approved') };
  }

  @HatchetStep(importFile, 'load')
  async load(_input: TaskPayload<typeof importFile>, ctx: HatchetContext) {
    const { rows } = await ctx.parentOutput<{ rows: number }>('clean');

    return { loaded: rows };
  }

  @HatchetOnFailure(importFile, { retries: 5 })
  giveUp({ fileId }: TaskPayload<typeof importFile>, ctx: HatchetContext) {
    this.failures.seen.push([fileId, ctx.errors()]);
  }
}

class Charges {
  private readonly failures = inject(Failures);

  @HatchetTask(charge)
  charge({ orderId }: TaskPayload<typeof charge>) {
    return { orderId };
  }

  @HatchetOnFailure(charge)
  refund({ orderId }: TaskPayload<typeof charge>) {
    this.failures.seen.push(orderId);
  }
}

const open: { close(): Promise<unknown> }[] = [];

afterEach(async () => {
  while (open.length) await open.pop()!.close();
});

async function create(
  providers: Class[],
  worker: HatchetModuleOptions['worker'] = false,
): Promise<Application> {
  @Module({ imports: [HatchetModule.forRoot({ ...off, worker })], providers })
  class AppModule {}

  const app = await Bunavel.create(AppModule);

  open.push(app);

  return app;
}

describe('defineWorkflow', () => {
  const define = (steps: Record<string, { parents?: string[] }>) => () =>
    defineWorkflow({ name: 'w', steps });

  test('refuses steps that could never run', () => {
    expect(define({})).toThrow('at least one step');
    expect(define({ a: { parents: ['b'] } })).toThrow('"a" comes after "b", which isn\'t one');
    expect(define({ a: {}, b: { parents: ['c'] }, c: { parents: ['b'] } })).toThrow(
      'steps wait for each other: "b", "c"',
    );
    expect(define({ load: {}, Load: {} })).toThrow('unique, whatever their case');
    expect(define({ a: {}, b: { parents: ['a'] }, c: { parents: ['a', 'b'] } })).not.toThrow();
  });

  test('@HatchetStep takes only its steps', () => {
    expect(() =>
      // @ts-expect-error: not a step
      HatchetStep(importFile, 'lode'),
    ).toThrow('"lode" isn\'t one of its steps');
  });
});

test('a workflow is not a task', () => {
  // @ts-expect-error: @HatchetStep handles it
  expect(() => HatchetTask(importFile)(() => {}, {} as never)).toThrow('defineWorkflow()');
});

describe('collecting workflows', () => {
  test('puts one together from the classes that handle it', async () => {
    const app = await create([Failures, CleanStep, LoadSteps, Charges]);

    await app.init();
    const registry = app.get(HatchetRegistry);
    const { steps, onFailure } = registry.getWorkflow('Import-File')!;

    expect([...steps].map(([name, s]) => [name, s.owner, s.durable])).toEqual([
      ['clean', 'CleanStep.clean', false],
      ['approve', 'LoadSteps.approve', true],
      ['load', 'LoadSteps.load', false],
    ]);
    expect(onFailure).toMatchObject({ owner: 'LoadSteps.giveUp', options: { retries: 5 } });
    expect(registry.workflows()).toHaveLength(1);
    expect(registry.list().map((t) => [t.owner, t.onFailure?.owner])).toEqual([
      ['Charges.charge', 'Charges.refund'],
    ]);
  });

  test('boot fails for a step nobody handles, or two do', async () => {
    class Again {
      @HatchetStep(importFile, 'clean')
      clean() {
        return { rows: 1 };
      }
    }

    await expect((await create([CleanStep], {})).init()).rejects.toThrow(
      'The Hatchet workflow "import-file" has no handler for "approve", "load"',
    );
    await expect((await create([Failures, CleanStep, LoadSteps, Again])).init()).rejects.toThrow(
      'Step "clean" of the Hatchet workflow "import-file" has two handlers: CleanStep.clean and Again.clean',
    );
  });

  test('boot fails for a name used twice, by a task or another workflow', async () => {
    class Task {
      @HatchetTask({ name: 'Import-File' })
      run() {}
    }
    const other = defineWorkflow({ name: 'import-file', steps: { only: {} } });

    class Other {
      @HatchetStep(other, 'only')
      only() {}
    }

    for (const cls of [Task, Other])
      await expect((await create([Failures, CleanStep, LoadSteps, cls])).init()).rejects.toThrow(
        'Duplicate Hatchet task name',
      );
  });

  test('boot fails for a failure handler of something not handled here', async () => {
    class Lonely {
      @HatchetOnFailure(charge)
      refund() {}
    }

    await expect((await create([Lonely], {})).init()).rejects.toThrow(
      '@HatchetOnFailure on Lonely.refund is for "charge", which has no handler',
    );
  });
});

describe('testing workflows', () => {
  test('a class can be tested without the other handlers', async () => {
    const steps = await create([CleanStep]);

    // It runs no worker, so it may also start.
    await steps.init();
    expect(await runHatchetStep(steps, importFile, 'clean', { fileId: 'f1' })).toEqual({ rows: 2 });
    await expect(runHatchetStep(steps, importFile, 'load', { fileId: 'f1' })).rejects.toThrow(
      'No handler for step "load"',
    );

    class Lonely {
      @HatchetOnFailure(charge)
      refund({ orderId }: TaskPayload<typeof charge>) {
        return `refunded ${orderId}`;
      }
    }

    expect(await runHatchetOnFailure(await create([Lonely]), charge, { orderId: 'o1' })).toBe(
      'refunded o1',
    );
  });

  test('steps and failure handlers run without Hatchet', async () => {
    const app = await create([Failures, CleanStep, LoadSteps, Charges]);
    const input = { fileId: 'f1' };

    expect(await runHatchetStep(app, importFile, 'clean', input)).toEqual({ rows: 2 });
    expect(
      await runHatchetStep(app, importFile, 'approve', input, { events: { approved: 'ann' } }),
    ).toEqual({ by: 'ann' });
    expect(
      await runHatchetStep(app, importFile, 'load', input, { parents: { clean: { rows: 7 } } }),
    ).toEqual({ loaded: 7 });
    await expect(runHatchetStep(app, importFile, 'load', input)).rejects.toThrow(
      'no output for "clean" in `parents`',
    );
    await runHatchetOnFailure(app, importFile, input, { errors: { load: 'disk full' } });
    await runHatchetOnFailure(app, charge, { orderId: 'o1' });
    expect(app.get(Failures).seen).toEqual([['f1', { load: 'disk full' }], 'o1']);
    await expect(runHatchetTask(app, defineTask({ name: 'nope' }), {})).rejects.toThrow(
      'The app has: charge, import-file',
    );
  });

  test('the recorder answers with the outputs of the steps', async () => {
    const hatchet = new HatchetRecorder().answer(importFile, () => ({
      clean: { rows: '3' },
      approve: {},
      load: { loaded: 3 },
    }));
    const result = await hatchet.run(importFile, { fileId: 'f1' });
    const rows: number = result.clean.rows;

    expect(rows).toBe(3);
    // @ts-expect-error: not the workflow's input
    await expect(hatchet.run(importFile, { file: 1 })).rejects.toThrow('fileId');
  });
});
