import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import {
  Bunavel,
  Controller,
  Module,
  Mount,
  Post,
  UploadedFile,
  UploadedFiles,
  randomFilename,
  type Application,
  type ConfiguresMiddleware,
  type Context,
  type Ctx,
  type MiddlewareConsumer,
  type Next,
  type MultipartPart,
} from 'bunavel';
import { IdempotencyModule, Idempotent } from 'bunavel/idempotency';
import { LocalDisk, MemoryDisk } from 'bunavel/storage';
import type { Server, Socket } from 'bun';
import { listenLocal, LOOPBACK } from './fixtures/listen';

const B = 'bnd42';
const TYPE = `multipart/form-data; boundary=${B}`;
const field = (name: string, value: string) =>
  `--${B}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`;
const file = (name: string, filename: string, content: string, type?: string) =>
  `--${B}\r\nContent-Disposition: form-data; name="${name}"; filename="${filename}"\r\n` +
  `${type ? `Content-Type: ${type}\r\n` : ''}\r\n${content}\r\n`;
const body = (...parts: string[]) => `${parts.join('')}--${B}--\r\n`;

const CountFiles = {
  doc: UploadedFile({ maxSize: '64kb', types: ['text/plain'], optional: true }),
  photos: UploadedFiles({ maxCount: 2, types: ['image/png'], extensions: ['.png'] }),
};
const RequiredFiles = { doc: UploadedFile() };
const SaveFiles = { file: UploadedFile({ maxSize: 100_000 }) };
const BigFiles = { video: UploadedFile({ maxSize: '64kb' }) };

/** The JSON answers below, loosely. */
interface Answer {
  message?: string;
  issues?: unknown[];
  parts?: unknown[];
  saved?: [string];
  contents?: string[];
  none?: null;
  fields?: string[];
}

const disk = new MemoryDisk();
let uploadDir = '';
let localDisk: LocalDisk;
let localRoot = '';
let lastHandlerError: Promise<unknown> = Promise.resolve();
let bytesSeenByHandler = 0;

/** What a handler saw: fields, and files with the bytes counted (never buffered). */
async function describeParts(parts: AsyncIterable<MultipartPart>) {
  const out: unknown[] = [];

  for await (const part of parts) {
    if (part.kind === 'field') out.push({ field: part.name, value: part.value });
    else {
      let bytes = 0;

      for await (const chunk of part.stream) bytes += chunk.byteLength;

      out.push({
        file: part.name,
        filename: part.filename,
        type: part.type,
        bytes,
        size: part.size,
      });
    }
  }

  return out;
}

@Controller('/s')
class StreamController {
  @Post('/count', { files: CountFiles, streamFiles: true })
  async count(ctx: Ctx<'/count', { files: typeof CountFiles; streamFiles: true }>) {
    const none: undefined = ctx.files;

    return { none: none ?? null, parts: await describeParts(ctx.multipart()) };
  }

  @Post('/required', { files: RequiredFiles, streamFiles: true })
  async required(ctx: Ctx<'/required', { files: typeof RequiredFiles; streamFiles: true }>) {
    const fields: string[] = [];

    // File streams are never read: each is skipped when the next part is asked for.
    for await (const part of ctx.multipart()) if (part.kind === 'field') fields.push(part.value);

    return { fields };
  }

  @Post('/save', { files: SaveFiles, streamFiles: true })
  async save(ctx: Ctx<'/save', { files: typeof SaveFiles; streamFiles: true }>) {
    const saved: string[] = [];

    for await (const part of ctx.multipart()) {
      if (part.kind === 'file') {
        const name = randomFilename({ name: part.filename });

        await part.saveTo(join(uploadDir, name));
        saved.push(name);
      }
    }

    return {
      saved,
      contents: await Promise.all(saved.map((n) => Bun.file(join(uploadDir, n)).text())),
    };
  }

  @Post('/store', { files: SaveFiles, streamFiles: true })
  async store(ctx: Ctx<'/store', { files: typeof SaveFiles; streamFiles: true }>) {
    for await (const part of ctx.multipart()) {
      if (part.kind === 'file') await part.store(disk, `up/${part.filename}`);
    }

    return { ok: true };
  }

  @Post('/store-local', { files: SaveFiles, streamFiles: true })
  async storeLocal(ctx: Ctx<'/store-local', { files: typeof SaveFiles; streamFiles: true }>) {
    for await (const part of ctx.multipart()) {
      if (part.kind === 'file') await part.store(localDisk, `up/${part.filename}`);
    }

    return { ok: true };
  }

  @Post('/limits')
  async limits(ctx: Ctx<'/limits'>) {
    return describeParts(
      ctx.multipart({ maxParts: 4, maxFields: 2, maxFieldsSize: 16, maxHeaderSize: 256 }),
    );
  }

  @Post('/body-limit', { maxBodySize: 1000 })
  async bodyLimit(ctx: Ctx<'/body-limit'>) {
    return describeParts(ctx.multipart());
  }

  @Post('/big', { files: BigFiles, streamFiles: true })
  async big(ctx: Ctx<'/big', { files: typeof BigFiles; streamFiles: true }>) {
    let settle!: (error: unknown) => void;

    lastHandlerError = new Promise((resolve) => (settle = resolve));
    bytesSeenByHandler = 0;

    try {
      for await (const part of ctx.multipart()) {
        if (part.kind === 'file')
          for await (const chunk of part.stream) bytesSeenByHandler += chunk.byteLength;
      }

      settle(undefined);
    } catch (error) {
      settle(error);
      throw error;
    }

    return { bytes: bytesSeenByHandler };
  }
}

@Module({ controllers: [StreamController] })
class AppModule {}

let app: Application;
let server: Server<unknown>;
let base = '';

beforeAll(async () => {
  uploadDir = await mkdtemp(join(tmpdir(), 'bunavel-stream-'));
  localRoot = await mkdtemp(join(tmpdir(), 'bunavel-stream-disk-'));
  localDisk = new LocalDisk({ root: localRoot });
  app = await Bunavel.create(AppModule);
  server = await listenLocal(app);
  base = server.url.href.replace(/\/$/, '');
});
afterAll(async () => {
  await app.close();
  await rm(uploadDir, { recursive: true, force: true });
  await rm(localRoot, { recursive: true, force: true });
});

const transports = [
  ['live', (path: string, init?: RequestInit) => fetch(`${base}${path}`, init)],
  ['app.handle', (path: string, init?: RequestInit) => app.handle(path, init)],
] as const;

describe.each(transports)('streamed uploads (%s)', (_, send) => {
  const post = (path: string, payload: string | ReadableStream<Uint8Array>, type = TYPE) =>
    send(path, { method: 'POST', body: payload, headers: { 'content-type': type } });
  const answer = async (res: Response) => ({
    status: res.status,
    body: (await res.json()) as Answer,
  });

  test('fields and files arrive in order, files checked against the route rules', async () => {
    const res = await post(
      '/s/count',
      body(
        field('title', 'Hé'),
        file('photos', 'a.png', 'png-bytes', 'image/png'),
        file('doc', 'notes.txt', 'x'.repeat(1000)),
        file('photos', 'b.png', ''),
        field('title', 'again'),
      ),
    );

    expect(await answer(res)).toEqual({
      status: 200,
      body: {
        none: null,
        parts: [
          { field: 'title', value: 'Hé' },
          { file: 'photos', filename: 'a.png', type: 'image/png', bytes: 9, size: 9 },
          {
            file: 'doc',
            filename: 'notes.txt',
            type: 'text/plain;charset=utf-8',
            bytes: 1000,
            size: 1000,
          },
          { file: 'photos', filename: 'b.png', type: 'image/png', bytes: 0, size: 0 },
          { field: 'title', value: 'again' },
        ],
      },
    });
  });

  test("a body from Bun's FormData streams the same way", async () => {
    const form = new FormData();

    form.append('photos', new File([new Uint8Array(5000)], 'p.png', { type: 'image/png' }));
    form.append('doc', new File([''], '', { type: 'application/octet-stream' }));

    const res = await send('/s/count', { method: 'POST', body: form });

    // The empty, nameless file (an empty file input) is no file at all.
    expect((await answer(res)).body.parts).toEqual([
      { file: 'photos', filename: 'p.png', type: 'image/png', bytes: 5000, size: 5000 },
    ]);
  });

  test.each([
    [
      'a file over maxSize',
      body(file('doc', 'a.txt', 'x'.repeat(70_000))),
      413,
      "File in 'doc' is larger than 65536 bytes",
    ],
    [
      'more files than maxCount',
      body(
        file('photos', 'a.png', '1'),
        file('photos', 'b.png', '2'),
        file('photos', 'c.png', '3'),
      ),
      413,
      "At most 2 files are accepted in 'photos'",
    ],
  ])('%s answers 413', async (_case, payload, status, message) => {
    const res = await answer(await post('/s/count', payload));

    expect(res.status).toBe(status);
    expect(res.body.message).toBe(message);
  });

  test.each([
    [
      'two files where one is expected',
      body(file('doc', 'a.txt', '1'), file('doc', 'b.txt', '2')),
      'Only one file is accepted',
    ],
    ['a file under an undeclared field', body(file('other', 'a.txt', '1')), 'Unexpected file'],
    ['text in a file field', body(field('photos', 'nope')), 'Expected a file'],
    [
      'a wrong type',
      body(file('photos', 'a.png', '1', 'image/gif')),
      "File type 'image/gif' is not accepted (expected image/png)",
    ],
    [
      'a wrong extension',
      body(file('photos', 'a.gif', '1', 'image/png')),
      "File extension '.gif' is not accepted (expected .png)",
    ],
    ['a missing required file', body(field('a', '1')), 'File is required'],
  ])('%s answers 400', async (_case, payload, message) => {
    const path = message === 'File is required' ? '/s/required' : '/s/count';
    const res = await answer(await post(path, payload));

    expect(res.status).toBe(400);
    expect(res.body.issues).toEqual(
      expect.arrayContaining([expect.objectContaining({ in: 'files', message })]),
    );
  });

  test('unread file streams are skipped', async () => {
    const res = await post(
      '/s/required',
      body(field('a', '1'), file('doc', 'big.bin', 'z'.repeat(200_000)), field('b', '2')),
    );

    expect(await answer(res)).toEqual({ status: 200, body: { fields: ['1', '2'] } });
  });

  test('a body that is not multipart answers 415, a malformed one 400', async () => {
    expect((await post('/s/count', '{}', 'application/json')).status).toBe(415);
    expect((await post('/s/limits', 'a=1', 'application/x-www-form-urlencoded')).status).toBe(415);
    expect(await answer(await post('/s/count', field('title', 'no end')))).toMatchObject({
      status: 400,
      body: { message: 'Malformed multipart body' },
    });
    expect((await post('/s/count', body(field('a', '1')), 'multipart/form-data')).status).toBe(400);
  });

  test.each([
    [
      'maxParts',
      body(
        field('a', '1'),
        field('b', '2'),
        file('f', 'f', ''),
        file('g', 'g', ''),
        file('h', 'h', ''),
      ),
      'at most 4 parts',
    ],
    ['maxFields', body(field('a', '1'), field('b', '2'), field('c', '3')), 'at most 2 text fields'],
    [
      'maxFieldsSize',
      body(field('a', '1234567890'), field('b', '1234567890')),
      'Text fields are larger than 16 bytes',
    ],
    ['maxHeaderSize', body(file('f', 'x'.repeat(300), '1')), 'headers are larger than 256 bytes'],
  ])('%s answers 413', async (_case, payload, message) => {
    const res = await answer(await post('/s/limits', payload));

    expect(res.status).toBe(413);
    expect(res.body.message).toContain(message);
  });

  test("the route's body limit applies, declared or counted", async () => {
    const large = body(file('f', 'f.bin', 'x'.repeat(2000)));

    expect((await post('/s/body-limit', large)).status).toBe(413);

    const chunked = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(large));
        controller.close();
      },
    });

    expect((await post('/s/body-limit', chunked)).status).toBe(413);
    expect((await post('/s/body-limit', body(field('a', 'small')))).status).toBe(200);
  });

  test('saveTo() writes the file, and removes it when the upload fails', async () => {
    const res = await answer(await post('/s/save', body(file('file', 'a.txt', 'saved bytes'))));

    expect(res.status).toBe(200);
    expect(res.body.contents).toEqual(['saved bytes']);
    await rm(join(uploadDir, res.body.saved![0]));

    const tooBig = await post('/s/save', body(file('file', 'b.txt', 'y'.repeat(150_000))));

    expect(tooBig.status).toBe(413);
    expect(await readdir(uploadDir)).toEqual([]);
  });

  test('store() on the local disk: a failed upload leaves no object and no temporary file', async () => {
    expect((await post('/s/store-local', body(file('file', 'ok.txt', 'kept')))).status).toBe(200);
    expect(await localDisk.text('up/ok.txt')).toBe('kept');

    const tooBig = await post('/s/store-local', body(file('file', 'big.txt', 'y'.repeat(150_000))));

    expect(tooBig.status).toBe(413);
    expect(await localDisk.exists('up/big.txt')).toBe(false);

    // Writes go to <root>/.bunavel/tmp first, then are moved into place.
    expect(await readdir(join(localRoot, '.bunavel', 'tmp'))).toEqual([]);
  });

  test('store() streams the file to a storage disk', async () => {
    const res = await post('/s/store', body(file('file', 'pic.png', 'png data', 'image/png')));

    expect(res.status).toBe(200);
    expect(await disk.text('up/pic.png')).toBe('png data');
    expect((await disk.stat('up/pic.png')).type).toBe('image/png');
  });
});

describe('streamed uploads over a socket', () => {
  /** Sends a chunked request piece by piece until the server answers; resolves with the answer and what was sent. */
  async function upload(path: string, pieces: () => Uint8Array | undefined, closeAfter?: number) {
    const state = { received: '', closed: false };
    let sent = 0;
    let answered!: () => void;
    const answer = new Promise<void>((resolve) => (answered = resolve));
    const socket: Socket<undefined> = await Bun.connect({
      hostname: LOOPBACK,
      port: server.port!,
      socket: {
        data(_, data) {
          state.received += new TextDecoder().decode(data);
          answered();
        },
        close() {
          state.closed = true;
          answered();
        },
        error() {},
      },
    });

    const write = async (bytes: Uint8Array) => {
      let rest = bytes;

      while (rest.length > 0 && !state.closed) {
        const n = socket.write(rest);

        rest = rest.subarray(Math.max(n, 0));

        if (rest.length > 0) await Bun.sleep(1);
      }
    };

    await write(
      new TextEncoder().encode(
        `POST ${path} HTTP/1.1\r\nHost: localhost\r\nContent-Type: ${TYPE}\r\nTransfer-Encoding: chunked\r\n\r\n`,
      ),
    );

    for (let piece = pieces(); piece && !state.received && !state.closed; piece = pieces()) {
      await write(
        Buffer.concat([
          Buffer.from(`${piece.length.toString(16)}\r\n`),
          piece,
          Buffer.from('\r\n'),
        ]),
      );
      sent += piece.length;

      if (closeAfter !== undefined && sent >= closeAfter) {
        socket.end();
        break;
      }

      await Bun.sleep(1);
    }

    await Promise.race([answer, Bun.sleep(2000)]);
    socket.end();

    return { status: Number(state.received.split(' ')[1]), sent };
  }

  const head = new TextEncoder().encode(
    `--${B}\r\nContent-Disposition: form-data; name="video"; filename="v.mp4"\r\n\r\n`,
  );

  const piecesOf = (total: number) => {
    let left = total;
    let first = true;

    return () => {
      if (first) {
        first = false;

        return head;
      }

      if (left <= 0) return undefined;

      left -= 16 * 1024;

      return new Uint8Array(16 * 1024).fill(0x61);
    };
  };

  test('maxSize answers 413 long before the whole body is sent, and the handler never buffers', async () => {
    const total = 8 * 1024 * 1024;
    const { status, sent } = await upload('/s/big', piecesOf(total));

    expect(status).toBe(413);
    expect(sent).toBeLessThan(total / 4);
    expect(await lastHandlerError).toMatchObject({ status: 413 });
    expect(bytesSeenByHandler).toBeLessThanOrEqual(64 * 1024);
  });

  test('a client that goes away mid-upload errors the iterator', async () => {
    await upload('/s/big', piecesOf(1024 * 1024), 32 * 1024);

    const error = await Promise.race([lastHandlerError, Bun.sleep(3000).then(() => 'timed out')]);

    expect(error).toBeInstanceOf(Error);
    expect(bytesSeenByHandler).toBeLessThan(64 * 1024);
  });
});

describe('streamFiles route options', () => {
  test('a body schema or missing files are refused at boot', async () => {
    @Controller('/x')
    class WithBody {
      @Post('/', { files: RequiredFiles, streamFiles: true, body: z.object({}) })
      up() {}
    }
    @Controller('/y')
    class WithoutFiles {
      @Post('/', { streamFiles: true })
      up() {}
    }
    @Module({ controllers: [WithBody] })
    class A {}
    @Module({ controllers: [WithoutFiles] })
    class C {}

    await expect(Bunavel.create(A).then((a) => a.handle('/x', { method: 'POST' }))).rejects.toThrow(
      "can't take a body schema",
    );
    await expect(Bunavel.create(C).then((a) => a.handle('/y', { method: 'POST' }))).rejects.toThrow(
      "streamFiles streams the files the route declares in 'files'",
    );
  });
});

describe('streamFiles with idempotency', () => {
  test('the default fingerprint refuses a streamed upload; fingerprint: false streams it', async () => {
    @Controller('/i')
    class Idem {
      @Post('/default', { files: SaveFiles, streamFiles: true })
      @Idempotent()
      async byDefault(ctx: Ctx<'/default', { files: typeof SaveFiles; streamFiles: true }>) {
        return describeParts(ctx.multipart());
      }

      @Post('/off', { files: SaveFiles, streamFiles: true })
      @Idempotent({ fingerprint: false })
      async off(ctx: Ctx<'/off', { files: typeof SaveFiles; streamFiles: true }>) {
        return describeParts(ctx.multipart());
      }
    }
    @Module({ imports: [IdempotencyModule.forRoot()], controllers: [Idem] })
    class M {}
    const idem = await Bunavel.create(M);
    const send = (path: string) =>
      idem.handle(path, {
        method: 'POST',
        body: body(file('file', 'a.txt', 'abc')),
        headers: { 'content-type': TYPE, 'idempotency-key': crypto.randomUUID() },
      });

    try {
      expect((await send('/i/default')).status).toBe(500);
      expect(await (await send('/i/off')).json()).toEqual([
        { file: 'file', filename: 'a.txt', type: 'text/plain;charset=utf-8', bytes: 3, size: 3 },
      ]);
    } finally {
      await idem.close();
    }
  });
});

describe('streamFiles typing and mounts', () => {
  test('ctx.files follows streamFiles', () => {
    type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
    type Files<S extends { files: typeof SaveFiles; streamFiles?: boolean }> = Ctx<'/', S>['files'];
    const checks: [
      Same<Files<{ files: typeof SaveFiles; streamFiles: true }>, undefined>,
      Same<
        Files<{ files: typeof SaveFiles; streamFiles: boolean }>,
        { readonly file: File } | undefined
      >,
      Same<Files<{ files: typeof SaveFiles; streamFiles: false }>, { readonly file: File }>,
      Same<Files<{ files: typeof SaveFiles }>, { readonly file: File }>,
    ] = [true, true, true, true];

    expect(checks).toEqual([true, true, true, true]);
  });

  test('ctx.multipart() in front of a mount refuses, rather than buffer the body', async () => {
    let refused: unknown;

    @Mount()
    class Echo {
      readonly path = '/echo';
      async fetch(req: Request) {
        return new Response(String((await req.bytes()).byteLength));
      }
    }
    @Module({ providers: [Echo] })
    class M implements ConfiguresMiddleware {
      configure(consumer: MiddlewareConsumer) {
        consumer
          .apply((ctx: Context, next: Next) => {
            try {
              ctx.multipart();
            } catch (error) {
              refused = error;
            }

            return next();
          })
          .forRoutes(Echo);
      }
    }
    const mounted = await Bunavel.create(M);

    try {
      const res = await mounted.handle('/echo', {
        method: 'POST',
        body: body(field('a', '1')),
        headers: { 'content-type': TYPE },
      });

      expect(res.status).toBe(200);
      expect(String(refused)).toContain("can't stream the body on a mount");
    } finally {
      await mounted.close();
    }
  });
});
