// Run by test/hatchet-engine.test.ts in a process of its own: an app that ran a task and waited
// for it must let the process end after close(), with nothing calling process.exit().
import { Bunavel, Module } from 'bunavel';
import {
  Hatchet,
  HatchetModule,
  HatchetRegistry,
  HatchetTask,
  defineTask,
  type HatchetContext,
} from 'bunavel/hatchet';

const ping = defineTask({ name: `exit-${crypto.randomUUID()}` });
const parent = defineTask({ name: `exit-parent-${crypto.randomUUID()}` });

class Pings {
  @HatchetTask(ping)
  run() {
    return { pong: true };
  }

  // Waits through the worker's own client.
  @HatchetTask(parent)
  async parent(_input: unknown, ctx: HatchetContext) {
    const outputs = await ctx.runChild(ping.name, {});

    return { child: outputs[ping.name] };
  }
}

@Module({
  imports: [HatchetModule.forRoot({ tls_config: { tls_strategy: 'none' } })],
  providers: [Pings],
})
class AppModule {}

const app = await Bunavel.create(AppModule);

await app.init();
await app.get(HatchetRegistry).ready();
console.log(JSON.stringify(await app.get(Hatchet).run(ping)));
console.log(JSON.stringify(await app.get(Hatchet).run(parent)));
await app.close();
console.log('closed');
