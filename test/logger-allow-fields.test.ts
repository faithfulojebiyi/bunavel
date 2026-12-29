// allowFields: only the fields it lists reach a line, on every path that writes fields (log
// calls, bindings, assigned fields, errors, HTTP access lines, forwarded records).
import { afterEach, describe, expect, test } from 'bun:test';
import { Bunavel, Controller, Get, inject, Module, type Application, type Ctx } from 'bunavel';
import { Logger, LoggerModule, type LoggerModuleOptions } from 'bunavel/logger';
import { captureLogs, testLoggerOptions } from 'bunavel/logger/testing';

function lines(options: LoggerModuleOptions = {}) {
  const out: string[] = [];
  const logger = Logger.create({
    format: 'json',
    buffer: false,
    ...options,
    destination: { write: (chunk: string) => void out.push(chunk) },
  });
  const json = (): Array<Record<string, any>> =>
    out
      .join('')
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l));

  return { logger, json };
}

const BUILT_INS = ['time', 'level', 'msg'];

describe('allowFields', () => {
  test('unlisted fields are dropped; listed ones and the line’s own keys stay', () => {
    const { logger, json } = lines({ allowFields: ['userId'] });

    logger.child('Uploads').info('stored', { userId: 'u1', fileName: 'tax-return.pdf' });
    const [l] = json();

    expect(Object.keys(l!).sort()).toEqual([...BUILT_INS, 'context', 'userId'].sort());
    expect(l).toMatchObject({ msg: 'stored', context: 'Uploads', userId: 'u1' });
    expect(JSON.stringify(l)).not.toContain('tax-return');
  });

  test('a nested path keeps only that leaf; a whole object keeps its subtree', () => {
    const { logger, json } = lines({ allowFields: ['user.id', 'order'] });

    logger.info('x', {
      user: { id: 7, email: 'a@b.c', profile: { name: 'Ann' } },
      order: { id: 1, lines: [{ sku: 'a' }] },
    });
    const [l] = json();

    expect(l!.user).toEqual({ id: 7 });
    expect(l!.order).toEqual({ id: 1, lines: [{ sku: 'a' }] });
  });

  test('wildcards: one level, array items by index, brackets', () => {
    const { logger, json } = lines({
      allowFields: ['items.*.sku', 'files[0].size', 'meta["x-id"]', '*.kind'],
    });

    logger.info('x', {
      items: [
        { sku: 'a', name: 'secret.pdf' },
        { sku: 'b', name: 'other.pdf' },
      ],
      files: [
        { size: 1, name: 'one.pdf' },
        { size: 2, name: 'two.pdf' },
      ],
      meta: { 'x-id': 'm1', other: 1 },
      upload: { kind: 'image', name: 'me.png' },
    });
    const [l] = json();

    expect(l!.items).toEqual([{ sku: 'a' }, { sku: 'b' }]);
    expect(l!.files).toEqual([{ size: 1 }]);
    expect(l!.meta).toEqual({ 'x-id': 'm1' });
    expect(l!.upload).toEqual({ kind: 'image' });
  });

  test('a value where only keys under it are allowed is dropped (strings, dates, buffers)', () => {
    const { logger, json } = lines({ allowFields: ['user.id', 'at.x', 'buf.x'] });

    logger.info('x', { user: 'ann', at: new Date(0), buf: Buffer.from('hi') });
    const [l] = json();

    expect(l).not.toHaveProperty('user');
    expect(l).not.toHaveProperty('at');
    expect(l).not.toHaveProperty('buf');
  });

  test('Maps, Headers and toJSON values are walked against the paths', () => {
    const { logger, json } = lines({ allowFields: ['map.a', 'h.accept', 'j.keep'] });

    logger.info('x', {
      map: new Map([
        ['a', 1],
        ['b', 2],
      ]),
      h: new Headers({ accept: 'json', 'x-file': 'secret.pdf' }),
      j: { toJSON: () => ({ keep: 1, drop: 2 }) },
    });
    const [l] = json();

    expect(l!.map).toEqual({ a: 1 });
    expect(l!.h).toEqual({ accept: 'json' });
    expect(l!.j).toEqual({ keep: 1 });
  });

  test('base fields, child bindings and fields clashing with the line’s keys follow the list', () => {
    const { logger, json } = lines({
      allowFields: ['service', 'tenant', '_requestId'],
      base: { service: 'billing', host: 'box-1' },
    });
    const child = logger.child({ tenant: 't1', fileName: 'a.pdf' });

    child.info('one', { requestId: 'mine', other: 1 });
    child.info('two');
    const [one, two] = json();

    expect(one).toMatchObject({ service: 'billing', tenant: 't1', _requestId: 'mine' });
    expect(one).not.toHaveProperty('host');
    expect(one).not.toHaveProperty('fileName');
    expect(one).not.toHaveProperty('other');
    expect(Object.keys(two!).sort()).toEqual([...BUILT_INS, 'service', 'tenant'].sort());
  });

  test('errors keep type, message, stack and causes; their own fields only when listed', () => {
    const { logger, json } = lines({ allowFields: ['err.code', 'err.cause.errno'] });
    const cause = Object.assign(new Error('disk'), { errno: -2, path: '/uploads/secret.pdf' });
    const err = Object.assign(new Error('failed', { cause }), {
      code: 'E_UPLOAD',
      fileName: 'secret.pdf',
    });
    const agg = new AggregateError([Object.assign(new Error('one'), { path: '/x.pdf' })], 'many');

    logger.error('upload failed', err);
    logger.error('many failed', agg);
    const [a, b] = json();

    expect(a!.err).toMatchObject({ type: 'Error', message: 'failed', code: 'E_UPLOAD' });
    expect(a!.err.stack).toContain('failed');
    expect(a!.err).not.toHaveProperty('fileName');
    expect(a!.err.cause).toMatchObject({ type: 'Error', message: 'disk', errno: -2 });
    expect(a!.err.cause).not.toHaveProperty('path');
    expect(b!.err.errors[0]).toMatchObject({ type: 'Error', message: 'one' });
    expect(b!.err.errors[0]).not.toHaveProperty('path');
  });

  test('allowing err keeps errors whole; an Error inside a field keeps its texts', () => {
    const { logger, json } = lines({ allowFields: ['err', 'failure.code'] });
    const err = Object.assign(new Error('a'), { path: '/p.pdf' });

    logger.error('x', err);
    logger.info('y', { failure: Object.assign(new Error('b'), { code: 'E', path: '/q.pdf' }) });
    const [x, y] = json();

    expect(x!.err.path).toBe('/p.pdf');
    expect(y!.failure).toMatchObject({ type: 'Error', message: 'b', code: 'E' });
    expect(y!.failure).not.toHaveProperty('path');
  });

  test('redaction still applies to allowed fields', () => {
    const { logger, json } = lines({
      allowFields: ['user', 'dsn'],
      redact: ['user.ssn'],
    });

    logger.info('x', {
      user: { id: 1, ssn: '123', password: 'hunter2' },
      dsn: 'postgres://u:secretpw@db/x',
    });
    const [l] = json();

    expect(l!.user).toEqual({ id: 1, ssn: '[redacted]', password: '[redacted]' });
    expect(l!.dsn).not.toContain('secretpw');
  });

  test('the message text is not a field: what is interpolated into it is written', () => {
    const { logger, json } = lines({ allowFields: [] });

    const fileName = 'tax-return.pdf';

    logger.info(`stored ${fileName}`, { fileName });
    const [l] = json();

    expect(l!.msg).toBe('stored tax-return.pdf');
    expect(Object.keys(l!).sort()).toEqual(BUILT_INS.sort());
  });

  test('objects appended to the message show their type alone, not their contents', () => {
    class User {
      id = 1;
      email = 'a@b.c';
    }
    const { logger, json } = lines({ allowFields: ['id'] });

    logger.info('got', new User(), [1, 2, 3], new Map([['k', 'secret.pdf']]), 42);
    logger.info(new User() as never);
    const [a, b] = json();

    expect(a!.msg).toBe('got [User] [Array(3)] [Map] 42');
    expect(b!.msg).toBe('[User]');

    const plain = lines();

    plain.logger.info('got', new User());
    expect(plain.json()[0]!.msg).toContain('a@b.c');
  });

  test('a partly allowed key whose value is censored or fails is dropped, note and all', () => {
    const { logger, json } = lines({
      allowFields: ['token.kind', 'u.x', 'boom.x'],
      serializers: {
        boom: () => {
          throw new Error('boom e@x');
        },
      },
    });

    logger.info('x', {
      token: 'abc',
      u: {
        toJSON() {
          throw new Error('secret-data');
        },
      },
      boom: { x: 1 },
    });
    const [l] = json();

    expect(l).not.toHaveProperty('token');
    expect(l).not.toHaveProperty('u');
    expect(l).not.toHaveProperty('boom');
    expect(JSON.stringify(l)).not.toContain('secret-data');
  });

  test('emptied containers stay; array positions shift under index paths', () => {
    const { logger, json } = lines({ allowFields: ['user.id', 'list.*.id', 'arr.1', 'a[*].b'] });

    logger.info('x', {
      user: { name: 'Ann' },
      list: [{ name: 'x' }],
      arr: ['zero', 'one'],
      a: [{ b: 1, c: 2 }],
    });
    const [l] = json();

    expect(l!.user).toEqual({});
    expect(l!.list).toEqual([{}]);
    expect(l!.arr).toEqual(['one']);
    expect(l!.a).toEqual([{ b: 1 }]);
  });

  test('records forwarded to a pino-style logger and captured records are filtered', () => {
    const got: Array<[object, string]> = [];
    const pinoLike = {
      levels: {},
      child: () => pinoLike,
      info: (o: object, m: string) => void got.push([o, m]),
      error: () => {},
    };
    const logger = Logger.create({ allowFields: ['id'], destination: pinoLike as never });
    const capture = captureLogs(logger);

    logger.info('x', { id: 1, fileName: 'a.pdf' });
    expect(got[0]![0]).toEqual({ id: 1 });
    expect(capture.records[0]!.fields).toEqual({ id: 1 });
  });

  test('invalid paths fail at module setup', () => {
    for (const bad of ['', 'a..b', '.a', 'a.', 'a[', ' a', 'a[b]', 'a[ * ].b']) {
      expect(() => LoggerModule.forRoot({ allowFields: [bad] })).toThrow(
        /invalid allowFields path/,
      );
    }

    expect(() => LoggerModule.forRoot({ allowFields: [1 as never] })).toThrow(
      /invalid allowFields path/,
    );
    expect(() => LoggerModule.forRoot({ allowFields: 'a' as never })).toThrow(/must be an array/);
    expect(() => Logger.create({ allowFields: ['a..b'] })).toThrow(/invalid allowFields path/);
    expect(() =>
      LoggerModule.forRoot({
        allowFields: ['a', 'a.b', '*.c', 'x[0]', 'x[*].y', 'h["x-y"]', "h['z']"],
      }),
    ).not.toThrow();
  });
});

describe('allowFields on HTTP access lines', () => {
  const apps: Application[] = [];

  afterEach(async () => {
    for (const app of apps.splice(0)) await app.close();
  });

  @Controller('/files')
  class Files {
    private readonly logger = inject(Logger);

    @Get('/:name')
    get(ctx: Ctx<'/:name'>) {
      this.logger.assign({ userId: 'u1', fileName: ctx.params.name });

      return 'ok';
    }

    @Get('/raw/:name')
    raw() {
      return 'ok';
    }
  }

  async function start(options: LoggerModuleOptions, capture = false) {
    const out: string[] = [];

    @Module({
      imports: [
        LoggerModule.forRoot(
          testLoggerOptions({
            buffer: false,
            destination: { write: (chunk: string) => void out.push(chunk) },
            ...options,
          }),
        ),
      ],
      controllers: [Files],
    })
    class AppModule {}
    const app = await Bunavel.create(AppModule);

    apps.push(app);
    const logs = capture ? captureLogs(app.get(Logger)) : undefined;

    await app.init();

    const json = (): Array<Record<string, any>> =>
      (logs ? logs.text() : out.join(''))
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l));

    return { app, json };
  }

  for (const capture of [false, true]) {
    test(`unlisted line keys and the path leave the line and its message (${capture ? 'record' : 'direct'})`, async () => {
      const { app, json } = await start(
        {
          allowFields: ['method', 'status', 'route', 'userId'],
          accessLog: { http: { userAgent: true } },
        },
        capture,
      );

      await app.handle('/files/tax-return.pdf', { headers: { 'user-agent': 'tests/1.0' } });
      await app.handle('/nope/secret.pdf');
      const [hit, miss] = json().filter((l) => l.context === 'http');

      expect(hit).toMatchObject({ method: 'GET', status: 200, route: '/files/:name' });
      expect(hit!.userId).toBe('u1');
      expect(hit!.msg).toMatch(/^GET \/files\/:name 200 [\d.]+ms$/);
      expect(miss!.msg).toMatch(/^GET 404 [\d.]+ms$/);

      for (const l of [hit!, miss!]) {
        expect(l).not.toHaveProperty('path');
        expect(l).not.toHaveProperty('durationMs');
        expect(l).not.toHaveProperty('userAgent');
        expect(l).not.toHaveProperty('fileName');
        expect(JSON.stringify(l)).not.toContain('.pdf');
      }
    });
  }

  test('lines written straight to a JSON destination (no assigned fields) are filtered too', async () => {
    const { app, json } = await start({
      allowFields: ['status'],
      accessLog: { http: { userAgent: true, bytes: true } },
    });

    await app.handle('/files/raw/tax-return.pdf', { headers: { 'user-agent': 'tests/1.0' } });
    const [l] = json().filter((x) => x.context === 'http');

    expect(Object.keys(l!).sort()).toEqual([...BUILT_INS, 'context', 'requestId', 'status'].sort());
    expect(l!.msg).toMatch(/^GET \/files\/raw\/:name 200 [\d.]+ms$/);
  });

  test('listing path keeps it in the line and the message', async () => {
    const { app, json } = await start({ allowFields: ['path', 'durationMs'] });

    await app.handle('/files/a.txt');
    const [l] = json().filter((x) => x.context === 'http');

    expect(l).toMatchObject({ path: '/files/a.txt' });
    expect(typeof l!.durationMs).toBe('number');
    expect(l!.msg).toStartWith('GET /files/a.txt 200');
    expect(l).not.toHaveProperty('method');
  });
});
