import type { SQL } from 'bun';
import type { SeederContext } from 'bunavel/sql/migrations';
import { GreetingService } from '../../app.module';

/** Writes a row with the app's GreetingService, or a plain one when run without the app. */
export async function seed(sql: SQL, context: SeederContext) {
  const text = context.app ? context.get(GreetingService).greet('seed') : 'no app';

  await sql`create table if not exists seeded (seeder text not null, text text not null)`;
  await sql`insert into seeded ${sql({ seeder: context.name, text })}`;
}
