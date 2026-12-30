import { describe, expect, test } from 'bun:test';
import { EventEmitter } from 'node:events';
import type { Worker } from '@hatchet-dev/typescript-sdk/v1';
import { heartbeatFallback } from '../packages/hatchet/src/worker/heartbeat-fallback';
import { WorkerSupervisor } from '../packages/hatchet/src/worker/worker-supervisor';

/** A worker of the SDK's shape, driven by the test. */
function fakeWorker({ ready = true, drain = Promise.resolve() as Promise<unknown> } = {}) {
  const life = Promise.withResolvers<void>();
  const calls = { stopped: 0, unregistered: 0, disposed: 0 };
  const worker = {
    start: () => life.promise,
    waitUntilReady: (ms: number) =>
      ready ? Promise.resolve() : Bun.sleep(Math.min(ms, 20)).then(() => Promise.reject('not yet')),
    stop: async () => {
      calls.stopped++;
      await drain;
      life.resolve();
    },
    _internal: { listener: { unregister: async () => void calls.unregistered++ } },
  } as unknown as Worker;

  return { worker, life, calls, dispose: () => void calls.disposed++ };
}

function supervise(create: () => Promise<ReturnType<typeof fakeWorker>>, shutdownTimeout?: number) {
  const lines: string[] = [];
  const supervisor = new WorkerSupervisor({
    create,
    shutdownTimeout,
    logger: { debug() {}, warn: (m) => void lines.push(m), error: (m) => void lines.push(m) },
  });

  supervisor.start();

  return { supervisor, lines };
}

async function until(check: () => boolean) {
  const deadline = Date.now() + 4_000;

  while (!check()) {
    if (Date.now() > deadline) throw new Error('timed out');

    await Bun.sleep(5);
  }
}

describe('WorkerSupervisor', () => {
  test('replaces a worker whose connection was lost for good', async () => {
    const workers = [fakeWorker(), fakeWorker()];
    let created = 0;
    const { supervisor, lines } = supervise(async () => workers[created++]!);

    await supervisor.ready;
    expect(supervisor.state).toBe('ACTIVE');
    expect(supervisor.worker).toBe(workers[0]!.worker);

    workers[0]!.life.reject(new Error('Could not subscribe after 20 retries'));
    await until(() => supervisor.state === 'RECONNECTING');
    expect(supervisor.worker).toBeUndefined();
    await until(() => supervisor.state === 'ACTIVE');
    expect(supervisor.worker).toBe(workers[1]!.worker);
    expect(workers[0]!.calls).toMatchObject({ stopped: 1, disposed: 1 });
    expect(lines).toEqual(['Hatchet worker: not connected, trying again in 1s']);
    await supervisor.close();
    expect(supervisor.state).toBe('CLOSED');
    expect(workers[1]!.calls).toMatchObject({ stopped: 1, disposed: 1 });
    expect(created).toBe(2);
  });

  test('a failed first attempt is reported, and retried', async () => {
    let attempts = 0;
    const fake = fakeWorker();
    const { supervisor } = supervise(async () => {
      if (++attempts === 1) throw new Error('unreachable');

      return fake;
    });

    await expect(supervisor.firstAttempt).rejects.toThrow('unreachable');
    await supervisor.ready;
    expect(attempts).toBe(2);
    await supervisor.close();
  });

  test('close() waits for running tasks, also those of a replaced worker', async () => {
    const task = Promise.withResolvers<void>();
    const old = fakeWorker({ drain: task.promise });
    const next = fakeWorker();
    const queue = [old, next];
    const { supervisor } = supervise(async () => queue.shift()!);

    await supervisor.ready;
    old.life.reject(new Error('lost'));
    await until(() => supervisor.worker === next.worker);
    let closed = false;
    const closing = supervisor.close().then(() => (closed = true));

    await Bun.sleep(30);
    expect(closed).toBe(false);
    task.resolve();
    await closing;
  });

  test('close() gives up after shutdownTimeout and unregisters, so tasks are reassigned', async () => {
    const forever = new Promise(() => {});
    const [old, stuck] = [fakeWorker({ drain: forever }), fakeWorker({ drain: forever })];
    const queue = [old, stuck];
    const { supervisor, lines } = supervise(async () => queue.shift()!, 30);

    await supervisor.ready;
    old.life.reject(new Error('lost'));
    await until(() => supervisor.worker === stuck.worker);
    await supervisor.close();

    // The replaced one, still finishing a task, too.
    for (const { calls } of [old, stuck])
      expect(calls).toEqual({ stopped: 1, unregistered: 1, disposed: 1 });

    expect(lines.slice(1)).toEqual([
      'Hatchet worker: tasks still running after 30 ms; aborting them',
    ]);
  });

  test('close() aborts what still runs, then waits for it to clean up', async () => {
    const task = Promise.withResolvers<void>();
    const busy = fakeWorker({ drain: task.promise });
    const steps: string[] = [];
    const supervisor = new WorkerSupervisor({
      create: async () => busy,
      shutdownTimeout: 100,
      logger: { debug() {}, warn() {}, error() {} },
      abortRunning: () => {
        steps.push('aborted');
        setTimeout(() => (steps.push('cleaned up'), task.resolve()), 30);
      },
    });

    supervisor.start();
    await supervisor.ready;
    await supervisor.close();
    expect(steps).toEqual(['aborted', 'cleaned up']);
    expect(busy.calls.unregistered).toBe(1);
  });

  test('closed while registering: the worker is stopped, never started', async () => {
    const gate = Promise.withResolvers<void>();
    const late = fakeWorker();
    const { supervisor } = supervise(async () => {
      await gate.promise;

      return late;
    });
    const ready = supervisor.ready.catch((e: Error) => e.message);

    await supervisor.close();
    expect(await ready).toBe('The app closed before the Hatchet worker was ready');
    gate.resolve();
    await until(() => late.calls.stopped === 1);
  });

  test('closed while connecting: it stays closed', async () => {
    // A task still running keeps the worker from ending first.
    const pending = fakeWorker({ ready: false, drain: new Promise(() => {}) });
    const { supervisor } = supervise(async () => pending, 100);

    supervisor.ready.catch(() => {});
    await Bun.sleep(10);
    await supervisor.close();
    await Bun.sleep(50);
    expect(supervisor.state).toBe('CLOSED');
    expect(pending.calls.stopped).toBe(1);
  });

  test('a worker that ends before it is ready counts as a failure', async () => {
    const dead = fakeWorker({ ready: false });

    dead.life.resolve();
    const { supervisor } = supervise(async () => dead);

    await expect(supervisor.firstAttempt).rejects.toThrow('stopped before it was ready');
    await supervisor.close();
  });
});

describe('heartbeatFallback', () => {
  /** The SDK's listener: `start()` makes the thread once, `stop()` ends it. */
  async function wrapped(startThread: () => EventEmitter) {
    const beats: { workerId: string }[] = [];
    const warnings: string[] = [];
    const heartbeat = {
      workerId: 'w1',
      client: { heartbeat: async (beat: { workerId: string }) => void beats.push(beat) },
      heartbeatWorker: undefined as EventEmitter | undefined,
      async start() {
        heartbeat.heartbeatWorker ??= startThread();
      },
      async stop() {
        heartbeat.heartbeatWorker = undefined;
      },
    };
    const internal = { createListener: async () => ({ heartbeat }) };

    heartbeatFallback({ _internal: internal } as unknown as Worker, {
      debug() {},
      warn: (m) => void warnings.push(m),
      error() {},
    });

    return { heartbeat: (await internal.createListener()).heartbeat, beats, warnings };
  }

  test('a thread that works is left to it, with one listener however often it reconnects', async () => {
    const thread = new EventEmitter();
    const { heartbeat, beats } = await wrapped(() => thread);

    for (let i = 0; i < 12; i++) await heartbeat.start();

    expect(thread.listenerCount('error')).toBe(1);
    expect(beats).toEqual([]);
  });

  test('a thread that fails, at once or later: heartbeats come from the main thread', async () => {
    const thread = new EventEmitter();
    const missing = await wrapped(() => {
      throw new Error("Cannot find module './heartbeat-worker'");
    });
    const broken = await wrapped(() => thread);

    await missing.heartbeat.start();
    await broken.heartbeat.start();
    thread.emit('error', new Error("Cannot find package 'yaml'"));

    for (const { heartbeat, beats, warnings } of [missing, broken]) {
      expect(beats).toMatchObject([{ workerId: 'w1' }]);
      // The stream reconnected: still one interval, and no new thread.
      await heartbeat.start();
      expect(beats).toHaveLength(1);
      await heartbeat.stop();
      await heartbeat.start();
      expect(beats).toHaveLength(2);
      expect(warnings).toHaveLength(1);
      await heartbeat.stop();
    }
  });

  test('a thread that fails after stop() starts nothing', async () => {
    const thread = new EventEmitter();
    const { heartbeat, beats } = await wrapped(() => thread);

    await heartbeat.start();
    await heartbeat.stop();
    thread.emit('error', new Error('terminated'));
    expect(beats).toEqual([]);
  });
});
