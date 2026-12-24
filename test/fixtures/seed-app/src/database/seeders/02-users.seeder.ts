import type { SQL } from 'bun';

export default async function seed(sql: SQL) {
  await sql`create table if not exists seeded (seeder text not null, text text not null)`;
  await sql`insert into seeded ${sql({ seeder: 'users', text: 'default export' })}`;
}
