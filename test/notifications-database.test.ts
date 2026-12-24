import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import { SQL } from 'bun';
import { SqlModule } from 'bunavel/sql';
import {
  DatabaseNotifications,
  NotificationSchemaError,
  NotificationService,
  NotificationsModule,
  SqlNotificationStore,
  databaseChannel,
  notificationsSchemaSql,
  testChannel,
} from 'bunavel/notifications';
import {
  OrderShipped,
  ada,
  boot,
  closeApps,
  grace,
  quiet,
  type User,
} from './fixtures/notifications';

/*
 * The database channel on a real database. SQLite runs in-process; the servers run when their
 * URL is set:
 *   TEST_PG_URL=postgres://postgres:pw@127.0.0.1:5432/test
 *   TEST_MYSQL_URL=mysql://root:pw@127.0.0.1:3306/test
 */
const TARGETS = [
  ['SQLite', ':memory:'],
  ['Postgres', process.env.TEST_PG_URL],
  ['MySQL', process.env.TEST_MYSQL_URL],
] as const;

for (const [label, url] of TARGETS.slice(1))
  if (process.env.TEST_REQUIRE_SERVICES && !url)
    throw new Error(`the ${label} URL is required when TEST_REQUIRE_SERVICES is set`);

const run = Bun.randomUUIDv7().replaceAll('-', '').slice(-8);
let seq = 0;
const cleanups: Array<() => Promise<void>> = [];

afterEach(closeApps);
afterAll(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

for (const [label, url] of TARGETS)
  describe.skipIf(!url)(`the database channel on ${label}`, () => {
    /** A client and a table of this test's own, dropped at the end. */
    function fresh(): { sql: SQL; table: string } {
      const sql = url === ':memory:' ? new SQL(':memory:') : new SQL({ url: url!, max: 4 });
      const table = `notif_${run}_${++seq}`;

      cleanups.push(async () => {
        await sql.unsafe(`drop table if exists ${table}`);
        await sql.unsafe(`drop table if exists ${table}_migrations`);
        await sql.close();
      });

      return { sql, table };
    }

    async function setUp() {
      const { sql, table } = fresh();
      const app = await boot([
        NotificationsModule.forRoot({
          channels: [databaseChannel({ sql, table }), testChannel('mail')],
          logger: quiet,
        }),
      ]);

      return {
        sql,
        table,
        notifications: app.get(NotificationService),
        inbox: app.get(DatabaseNotifications),
      };
    }

    test('stores toDatabase() per notifiable; list, unread count, mark read and delete', async () => {
      const { notifications, inbox } = await setUp();
      const [first] = await notifications.send(
        [ada, grace],
        new OrderShipped('d-1', ['database', 'mail']),
      );

      await Bun.sleep(2);
      await notifications.send(ada, new OrderShipped('d-2', ['database']));

      const list = await inbox.list(ada);

      expect(list.map((n) => n.data)).toEqual([
        { orderId: 'd-2', total: 42 },
        { orderId: 'd-1', total: 42 },
      ]);
      expect(list[1]).toMatchObject({
        id: first!.id,
        type: 'order.shipped',
        notifiableType: 'user',
        notifiableId: '1',
        readAt: null,
      });
      expect(list[1]!.createdAt).toBeInstanceOf(Date);
      expect(await inbox.unreadCount(ada)).toBe(2);
      expect(await inbox.unreadCount(grace)).toBe(1);

      expect(await inbox.markRead(ada, list[1]!.id)).toBe(1);
      expect(await inbox.markRead(ada, list[1]!.id)).toBe(0);
      expect((await inbox.get(ada, list[1]!.id))?.readAt).toBeInstanceOf(Date);
      expect((await inbox.list(ada, { unread: true })).map((n) => n.id)).toEqual([list[0]!.id]);
      expect((await inbox.list(ada, { unread: false })).map((n) => n.id)).toEqual([list[1]!.id]);
      expect(await inbox.markUnread(ada, [list[1]!.id])).toBe(1);
      expect(await inbox.markAllRead(ada)).toBe(2);
      expect(await inbox.unreadCount(ada)).toBe(0);

      // Pages: older than the last id seen.
      expect((await inbox.list(ada, { limit: 1 })).map((n) => n.id)).toEqual([list[0]!.id]);
      expect((await inbox.list(ada, { before: list[0]!.id })).map((n) => n.id)).toEqual([
        list[1]!.id,
      ]);

      // Another notifiable's id is not found.
      expect(await inbox.get(grace, list[0]!.id)).toBeUndefined();
      expect(await inbox.delete(grace, list[0]!.id)).toBe(0);
      expect(await inbox.delete(ada, [list[0]!.id])).toBe(1);
      expect(await inbox.deleteAll(ada)).toBe(1);
      expect(await inbox.list(ada)).toEqual([]);
      expect(await inbox.unreadCount(grace)).toBe(1);
    });

    test('inserting the same id twice keeps one row (a queued retry)', async () => {
      const { sql, table } = fresh();
      const store = new SqlNotificationStore(sql, { table });
      const row = {
        id: 'n-1',
        type: 't',
        notifiableType: 'user',
        notifiableId: '1',
        data: { a: 1 },
        createdAt: Date.now(),
      };

      await store.insert(row);
      await store.insert({ ...row, data: { a: 2 } });

      const list = await store.list({ type: 'user', id: '1' });

      expect(list.map((n) => n.data)).toEqual([{ a: 1 }]);
      expect(await store.version()).toBe(1);
    });

    test('a notifiable without an id fails the channel only', async () => {
      const { notifications } = await setUp();
      const [result] = await notifications.send(
        { email: 'x@y.dev' } as unknown as User,
        new OrderShipped('d-3', ['database', 'mail']),
      );

      expect((result!.channels[0]!.error as Error).message).toContain('the notifiable has no id');
      expect(result!.channels[1]!.status).toBe('sent');
    });

    test('with migrate off, a missing table fails at boot naming the SQL to apply', async () => {
      const { sql, table } = fresh();

      await expect(
        boot([
          NotificationsModule.forRoot({
            channels: [databaseChannel({ sql, table, migrate: false })],
            logger: quiet,
          }),
        ]),
      ).rejects.toThrow(NotificationSchemaError);
    });
  });

describe('the database channel', () => {
  test("uses SqlModule's connection by default", async () => {
    const app = await boot([
      SqlModule.forRoot({ url: ':memory:' }),
      NotificationsModule.forRoot({ channels: [databaseChannel()], logger: quiet }),
    ]);

    await app.get(NotificationService).send(ada, new OrderShipped('d-4', ['database']));
    expect(await app.get(DatabaseNotifications).unreadCount(ada)).toBe(1);
  });

  test('DatabaseNotifications without the channel names the fix', async () => {
    const app = await boot([
      NotificationsModule.forRoot({ channels: [testChannel('mail')], logger: quiet }),
    ]);

    expect(() => app.get(DatabaseNotifications).store()).toThrow('needs the database channel');
  });

  test('notificationsSchemaSql() prints the DDL per dialect; table names are checked', () => {
    const pg = notificationsSchemaSql('postgres', { table: 'app.notifications' });

    expect(pg).toContain('create table if not exists "app"."notifications_migrations"');
    expect(pg).toContain(
      'create index if not exists "notifications_owner_idx" on "app"."notifications"',
    );
    expect(pg).toContain('insert into "app"."notifications_migrations"');
    expect(notificationsSchemaSql('mysql')).toContain('engine=InnoDB');
    expect(notificationsSchemaSql('sqlite')).toContain('read_at integer');
    expect(() => notificationsSchemaSql('sqlite', { table: 'a.b' })).toThrow(
      'table must be letters',
    );
    expect(() => notificationsSchemaSql('oracle' as never)).toThrow('dialect must be');
  });
});
