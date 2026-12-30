import { inject } from 'bunavel';
import {
  Hatchet,
  HatchetDurableTask,
  HatchetTask,
  defineTask,
  type HatchetDurableContext,
  type HatchetModuleOptions,
  type TaskPayload,
} from 'bunavel/hatchet';
import { z } from 'zod';

// For the tests without an engine: the client points at a port nothing listens on. A token is a JWT the SDK
// reads the tenant from.
const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
const token = `${part({ alg: 'none' })}.${part({ sub: crypto.randomUUID() })}.x`;

export const quiet = { debug() {}, warn() {}, error() {} };
export const unreachable: HatchetModuleOptions = {
  token,
  host_port: '127.0.0.1:1',
  api_url: 'http://127.0.0.1:1',
  tls_config: { tls_strategy: 'none' },
  retrier: { maxAttempts: 1 },
  logger: quiet,
};

export const charge = defineTask({
  name: 'charge',
  input: z.object({ orderId: z.string(), amount: z.coerce.number() }),
  output: z.object({ receipt: z.string() }),
});
export const fulfil = defineTask({ name: 'fulfil', input: z.object({ orderId: z.string() }) });

export class Payments {
  charge(orderId: string, amount: number) {
    return `${orderId}:${amount.toFixed(2)}`;
  }
}

export class Orders {
  private readonly payments = inject(Payments);
  private readonly hatchet = inject(Hatchet);

  @HatchetTask(charge)
  charge({ orderId, amount }: TaskPayload<typeof charge>) {
    return { receipt: this.payments.charge(orderId, amount) };
  }

  @HatchetDurableTask(fulfil)
  async fulfil({ orderId }: TaskPayload<typeof fulfil>, ctx: HatchetDurableContext) {
    const { receipt } = await this.hatchet.run(charge, { orderId, amount: 5 });

    await ctx.sleepFor('24h');
    const { by } = await ctx.waitForEvent('order:approved');

    return { receipt, by };
  }
}
