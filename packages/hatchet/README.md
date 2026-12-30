# @bunavel/hatchet

> An internal part of [`bunavel`](../bunavel/README.md), not published on its own: install `bunavel` and import this module from the `bunavel` entry named below.

Hatchet tasks and workflows for bunavel: `HatchetModule`, `@HatchetTask`, `@HatchetDurableTask`, `@HatchetStep` and `@HatchetOnFailure` on provider methods with dependency injection, contracts with validated input and output, a worker that starts, reconnects and drains with the app, and testing helpers.

## Install

```sh
bun add bunavel @hatchet-dev/typescript-sdk
```

`bunavel` re-exports it as `bunavel/hatchet` and `bunavel/hatchet/testing`.

## Example

```ts
import { inject } from 'bunavel';
import { defineTask, HatchetTask, type TaskPayload } from 'bunavel/hatchet';
import { z } from 'zod';
import { PaymentsService } from './payments.service';

export const chargeOrder = defineTask({
  name: 'charge-order',
  input: z.object({ orderId: z.string() }),
  retries: 3,
});

export class OrderTasks {
  private readonly payments = inject(PaymentsService);

  @HatchetTask(chargeOrder)
  async charge({ orderId }: TaskPayload<typeof chargeOrder>) {
    return { chargeId: await this.payments.charge(orderId) };
  }
}
```

## Documentation

- [/docs/application/hatchet](https://github.com/faithfulojebiyi/bunavel/blob/main/docs/content/docs/application/hatchet.mdx)

## License

MIT
