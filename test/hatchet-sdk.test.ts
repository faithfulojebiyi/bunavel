import { describe, expect, spyOn, test } from 'bun:test';
import { dirname, join } from 'node:path';
import { defineTask } from 'bunavel/hatchet';
import { IdempotencyCollisionError, SdkHatchet } from '../packages/hatchet/src/utils/peers';
import { runError } from '../packages/hatchet/src/utils/run-error';
import { sdkOptions } from '../packages/hatchet/src/utils/sdk-options';
import { workerFactory } from '../packages/hatchet/src/worker/create-worker';

// bunavel/hatchet uses parts of the SDK that aren't public, and does nothing where one is
// missing. This fails when an update of the SDK renames one.
const sdk = dirname(dirname(Bun.resolveSync('@hatchet-dev/typescript-sdk/v1', import.meta.dir)));
const logger = () => ({ debug() {}, info() {}, green() {}, warn() {}, error() {} });
const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
const options = {
  token: `${part({ alg: 'none' })}.${part({ sub: crypto.randomUUID() })}.x`,
  host_port: '127.0.0.1:1',
  api_url: 'http://127.0.0.1:1',
  tls_config: { tls_strategy: 'none' as const },
};

describe('what bunavel/hatchet uses of the SDK', () => {
  test('the listener of a worker, and its heartbeat', () => {
    const { InternalWorker } = require(join(sdk, 'v1/client/worker/worker-internal.js'));
    const { ActionListener } = require(join(sdk, 'clients/dispatcher/action-listener.js'));
    const client = { heartbeat() {} };
    const listener = new ActionListener({ config: { logger }, client }, 'worker-1');

    expect(InternalWorker.prototype.createListener).toBeFunction();
    expect(String(InternalWorker.prototype.start)).toContain('this.createListener()');
    expect(String(InternalWorker.prototype.start)).toContain('this.listener = listener');
    expect(String(InternalWorker.prototype.registerActions)).toContain('workflow.onFailure');
    expect(String(ActionListener.prototype.getListenClient)).toContain('this.heartbeat.start()');
    expect(listener.unregister).toBeFunction();
    expect(listener.heartbeat).toMatchObject({ workerId: 'worker-1', client });
    expect(listener.heartbeat.start).toBeFunction();
    expect(listener.heartbeat.stop).toBeFunction();
    expect(String(listener.heartbeat.start)).toContain('this.heartbeatWorker = ');
  });

  test('the context of a handler, and the class of its errors', () => {
    const { Context } = require(join(sdk, 'v1/client/worker/context.js'));
    const { default: HatchetError } = require(join(sdk, 'util/errors/hatchet-error.js'));

    expect('abortController' in Context.prototype).toBeTrue();
    expect(Object.getPrototypeOf(IdempotencyCollisionError)).toBe(HatchetError);
  });

  test('a failed run is told from other errors', () => {
    const { default: HatchetError } = require(join(sdk, 'util/errors/hatchet-error.js'));
    const failed = JSON.stringify({ message: 'no disk', stack: 'at x' });

    for (const [error, durable] of [
      [[failed], false],
      [[failed], true],
      [new HatchetError(failed), true],
      [new Error(failed), false],
    ] as const)
      expect(runError('t', error, durable)).toMatchObject({
        name: 'HatchetRunFailedError',
        errors: ['no disk'],
      });

    // A failed request, a lost stream, a collision.
    for (const [error, durable] of [
      [new HatchetError('unavailable', { cause: new Error('x') }), true],
      [new HatchetError('unavailable'), false],
      [new Error('durable stream disconnected'), true],
      [new IdempotencyCollisionError('run-1'), true],
    ] as const)
      expect(runError('t', error, durable)).toBe(error);
  });

  test('an idempotency key gets the name of its task', () => {
    const task = defineTask({
      name: 'Send"it',
      idempotency: { strategy: 'ttl', expression: 'input.id', ttlMs: 1 },
    });

    expect(sdkOptions(task, 'dev_').idempotency).toEqual({
      strategy: 'ttl',
      expression: '"dev_send\\"it:" + string(input.id)',
      ttlMs: 1,
    });
  });

  test('a client whose registration failed is used again, one with a worker is not', async () => {
    const seen: unknown[] = [];
    let fail = true;
    const worker = spyOn(SdkHatchet.prototype, 'worker').mockImplementation(async function (
      this: unknown,
    ) {
      seen.push(this);

      if (fail) throw new Error('unreachable');

      return {} as never;
    });

    try {
      const none = { tasks: new Map(), workflows: new Map(), failures: new Map() };
      const create = workerFactory(
        { ...options, logger: { debug() {}, warn() {}, error() {} } },
        none,
      );

      await expect(create()).rejects.toThrow('unreachable');
      fail = false;
      await create();
      await create();
      expect(seen[1]).toBe(seen[0]);
      expect(seen[2]).not.toBe(seen[1]);
    } finally {
      worker.mockRestore();
    }
  });

  test('the two streams of a client', async () => {
    const client = new SdkHatchet({ ...options, logger: logger as never });

    // Made on first use.
    void client.admin;

    for (const listener of [client._listener, client._admin?.listenerClient] as any[]) {
      const { RunGrpcPooledListener } = require(
        join(sdk, 'clients/listeners/run-listener/pooled-child-listener-client.js'),
      );

      expect(String(listener.constructor)).toContain('this.pooledListener = new ');
      expect(RunGrpcPooledListener.prototype.init).toBeFunction();
      expect(String(RunGrpcPooledListener)).toContain('this.signal = ');
      expect(String(RunGrpcPooledListener)).toContain('this.client = ');
      expect(String(RunGrpcPooledListener)).toContain('client.subscribeToWorkflowRuns(');
    }
  });
});
