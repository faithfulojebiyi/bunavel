import { describe, expect, test } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HttpException, UploadedFile, UploadedFiles, type MultipartPart } from 'bunavel';
import {
  readMultipart,
  type ResolvedMultipartOptions,
} from '../packages/http/src/http/upload/multipart/read-multipart';

/** Deterministic PRNG (mulberry32), so a failure reproduces from its seed. */
function rng(seed: number) {
  let a = seed >>> 0;

  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;

    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);

    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const int = (min: number, max: number) => min + Math.floor(next() * (max - min + 1));
  const pick = <T>(list: readonly T[]): T => list[int(0, list.length - 1)]!;

  return { next, int, pick };
}

type Rng = ReturnType<typeof rng>;

const enc = new TextEncoder();

const DEFAULTS: ResolvedMultipartOptions = {
  files: undefined,
  maxBodySize: undefined,
  maxParts: 10_000,
  maxFields: 10_000,
  maxFieldsSize: 64 * 1024 * 1024,
  maxHeaderSize: 16 * 1024,
};

/** `body` as a stream of chunks of the given sizes (the last one takes the rest). */
function chunked(body: Uint8Array, sizes: readonly number[]): ReadableStream<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let at = 0;

  for (const size of sizes) {
    if (at >= body.length) break;

    chunks.push(body.slice(at, at + size));
    at += size;
  }

  if (at < body.length) chunks.push(body.slice(at));

  return new ReadableStream({
    pull(controller) {
      const chunk = chunks.shift();

      if (chunk) controller.enqueue(chunk);
      else controller.close();
    },
  });
}

type Entry = [name: string, value: string] | [name: string, 'FILE', string, string, string];

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');

async function streamed(
  body: Uint8Array,
  contentType: string,
  sizes: readonly number[] = [body.length],
  options: Partial<ResolvedMultipartOptions> = {},
): Promise<Entry[]> {
  const out: Entry[] = [];
  const parts = readMultipart(
    chunked(body, sizes),
    contentType,
    { ...DEFAULTS, ...options },
    undefined,
  );

  for await (const part of parts) {
    out.push(
      part.kind === 'field'
        ? [part.name, part.value]
        : [
            part.name,
            'FILE',
            part.filename,
            part.type,
            hex(await new Response(part.stream).bytes()),
          ],
    );
  }

  return out;
}

/** What Bun's formData() makes of the same body, minus empty nameless files (no file at all). */
async function buffered(body: Uint8Array, contentType: string): Promise<Entry[]> {
  const form = await new Response(body, { headers: { 'content-type': contentType } }).formData();
  const out: Entry[] = [];

  for (const [name, value] of form) {
    if (typeof value === 'string') out.push([name, value]);
    else if (value.size > 0 || value.name)
      out.push([name, 'FILE', value.name ?? '', value.type, hex(await value.bytes())]);
  }

  return out;
}

const NAMES = [
  'a',
  'file',
  'émoji 😀',
  '日本語',
  'a;b',
  'name=x',
  'with space',
  'a%22b',
  'x'.repeat(200),
];
const FILENAMES = [
  'x.png',
  'résumé.pdf',
  '日本.txt',
  'a b.tar.gz',
  'noext',
  'X.HTML',
  'x.svg',
  'x.qqq',
  'f;g.txt',
  '',
];
const TYPES = [
  undefined,
  'application/octet-stream',
  'image/png',
  'text/plain;charset=utf-8',
  'IMAGE/GIF',
  'application/json',
];

/** Bytes that look like a boundary to a careless parser: they are content. */
function trickyBytes(r: Rng, boundary: string): Uint8Array {
  const pieces: Uint8Array[] = [];
  const n = r.int(0, 6);

  for (let i = 0; i < n; i++) {
    switch (r.int(0, 6)) {
      case 0:
        pieces.push(enc.encode(`\r\n--${boundary}x`));
        break;
      case 1:
        pieces.push(enc.encode(`\r\n--${boundary}\t-\r\n`));
        break;
      case 2:
        pieces.push(enc.encode(`\r\n--${boundary.slice(0, r.int(0, boundary.length - 1))}`));
        break;
      case 3:
        pieces.push(enc.encode('\r\n\r\n\r\r\n'));
        break;
      case 4:
        pieces.push(crypto.getRandomValues(new Uint8Array(r.int(0, 3000))));
        break;
      default:
        pieces.push(enc.encode('héllo wörld '.repeat(r.int(0, 50))));
    }
  }

  return Buffer.concat(pieces);
}

/** A hand-built body the way browsers send one: quoted parameters, CRLF lines. */
function handBuilt(r: Rng): { body: Uint8Array; contentType: string } {
  const boundary = r.pick([
    'XyZ',
    '----WebKitFormBoundary7MA4YWxkTrZu0gW',
    "a'()+_,-./:=?b",
    'b'.repeat(70),
  ]);
  const quoted = r.next() < 0.5;
  const pieces: Uint8Array[] = [enc.encode(r.next() < 0.2 ? 'preamble text\r\n' : '')];
  const parts = r.int(0, 8);

  for (let i = 0; i < parts; i++) {
    const name = r.pick(NAMES);
    const isFile = r.next() < 0.5;
    const type = r.pick(TYPES);
    let head = `--${boundary}\r\nContent-Disposition: form-data; name="${name}"`;

    if (isFile) head += `; filename="${r.pick(FILENAMES)}"`;

    head += '\r\n';

    if (type !== undefined && (isFile || r.next() < 0.3)) head += `Content-Type: ${type}\r\n`;

    pieces.push(enc.encode(`${head}\r\n`));
    pieces.push(
      isFile ? trickyBytes(r, boundary) : enc.encode(r.next() < 0.2 ? '' : `välue ${i} ✓`),
    );
    pieces.push(enc.encode('\r\n'));
  }

  pieces.push(enc.encode(`--${boundary}--${r.next() < 0.3 ? '\r\nepilogue' : '\r\n'}`));

  return {
    body: Buffer.concat(pieces),
    contentType: `multipart/form-data; boundary=${quoted ? `"${boundary}"` : boundary}`,
  };
}

/** A body Bun's own FormData serializer writes. */
async function serialized(r: Rng): Promise<{ body: Uint8Array; contentType: string }> {
  const form = new FormData();
  const parts = r.int(0, 8);

  for (let i = 0; i < parts; i++) {
    if (r.next() < 0.5) form.append(r.pick(NAMES), `välue ${i}\r\n✓`);
    else {
      const filename = r.pick(FILENAMES.filter(Boolean));
      const type = r.pick(TYPES);

      form.append(
        r.pick(NAMES),
        new File(
          [crypto.getRandomValues(new Uint8Array(r.int(0, 5000)))],
          filename,
          type ? { type } : {},
        ),
      );
    }
  }

  const res = new Response(form);

  return { body: await res.bytes(), contentType: res.headers.get('content-type')! };
}

function splits(r: Rng, length: number): number[][] {
  return [
    [length],
    Array.from({ length: Math.min(length, 400) }, () => 1),
    Array.from({ length: 64 }, () => r.int(1, 97)),
    Array.from({ length: 16 }, () => r.int(1, 8192)),
  ];
}

describe('multipart parser: parity with Bun formData()', () => {
  test('hand-built bodies, every chunking', async () => {
    for (let seed = 1; seed <= 250; seed++) {
      const r = rng(seed);
      const { body, contentType } = handBuilt(r);
      const expected = await buffered(body, contentType);

      for (const sizes of splits(r, body.length)) {
        expect({ seed, parts: await streamed(body, contentType, sizes) }).toEqual({
          seed,
          parts: expected,
        });
      }
    }
  });

  test("bodies from Bun's FormData serializer, every chunking", async () => {
    for (let seed = 1000; seed < 1150; seed++) {
      const r = rng(seed);
      const { body, contentType } = await serialized(r);
      const expected = await buffered(body, contentType);

      for (const sizes of splits(r, body.length)) {
        expect({ seed, parts: await streamed(body, contentType, sizes) }).toEqual({
          seed,
          parts: expected,
        });
      }
    }
  });

  test('fields only, empty files, many parts, one large file', async () => {
    const form = new FormData();

    for (let i = 0; i < 500; i++) form.append(`f${i}`, String(i));

    form.append('empty', new File([], 'empty.txt'));
    form.append(
      'big',
      new File([crypto.getRandomValues(new Uint8Array(3 * 1024 * 1024))], 'big.bin'),
    );

    const res = new Response(form);
    const body = await res.bytes();
    const type = res.headers.get('content-type')!;

    expect(
      await streamed(
        body,
        type,
        Array.from({ length: 200 }, (_, i) => 1 + ((i * 7919) % 65536)),
      ),
    ).toEqual(await buffered(body, type));
  });
});

const B = 'XyZ';
const TYPE = `multipart/form-data; boundary=${B}`;
const part = (headers: string, content: string) => `--${B}\r\n${headers}\r\n\r\n${content}\r\n`;
const field = (name: string, value: string) =>
  part(`Content-Disposition: form-data; name="${name}"`, value);
const close = `--${B}--\r\n`;

async function failure(body: string, options: Partial<ResolvedMultipartOptions> = {}, type = TYPE) {
  try {
    await streamed(enc.encode(body), type, [3, 5, 7, 11, 13], options);
  } catch (error) {
    if (error instanceof HttpException) return { status: error.status, body: error.body };

    throw error;
  }

  throw new Error('expected a failure');
}

describe('multipart parser: malformed bodies answer 400', () => {
  test.each([
    ['no final boundary', field('a', '1')],
    ['cut off in a part', `--${B}\r\nContent-Disposition: form-data; name="a"\r\n\r\nhel`],
    ['cut off in headers', `--${B}\r\nContent-Disposition: form-data; na`],
    ['an empty body', ''],
    ['a header line without a colon', part('Content-Disposition form-data; name="a"', 'x') + close],
    ['a folded header', part('Content-Disposition: form-data;\r\n name="a"', 'x') + close],
    [
      'a boundary line ending in LF only',
      `--${B}\nContent-Disposition: form-data; name="a"\n\nx\n${close}`,
    ],
  ])('%s', async (_, body) => {
    expect(await failure(body)).toEqual({ status: 400, body: 'Malformed multipart body' });
  });

  test.each([
    ['no boundary', 'multipart/form-data'],
    ['an empty boundary', 'multipart/form-data; boundary=""'],
    ['a boundary over 70 characters', `multipart/form-data; boundary=${'b'.repeat(71)}`],
    ['a boundary with a character RFC 2046 refuses', 'multipart/form-data; boundary=a{b'],
    ['a boundary ending in a space', 'multipart/form-data; boundary="ab "'],
  ])('%s', async (_, type) => {
    expect(await failure(field('a', '1') + close, {}, type)).toMatchObject({ status: 400 });
  });
});

describe('multipart parser: RFC details', () => {
  test('boundary-like content, transport padding, a quoted boundary and an epilogue', async () => {
    const body =
      `preamble\r\n--${B}   \t\r\nContent-Disposition: form-data; name="a"\r\n\r\nx\r\n--${B}y\r\n--${B}\r\n` +
      `content-disposition: FORM-DATA; NAME=b; FILENAME="q\\"uote.txt"\r\n\r\nz\r\n--${B}--epilogue`;
    const parts = await streamed(
      enc.encode(body),
      `multipart/form-data; boundary="${B}"`,
      [1, 2, 3],
    );

    expect(parts).toEqual([
      ['a', `x\r\n--${B}y`],
      ['b', 'FILE', 'q"uote.txt', 'text/plain;charset=utf-8', hex(enc.encode('z'))],
    ]);
  });

  test('`--boundary` without the CRLF before it is content', async () => {
    const body =
      part('Content-Disposition: form-data; name="f"; filename="a.bin"', `ab--${B}\r\ncd`) + close;

    expect(await streamed(enc.encode(body), TYPE, [2, 3])).toEqual([
      ['f', 'FILE', 'a.bin', '', hex(enc.encode(`ab--${B}\r\ncd`))],
    ]);
  });

  test('parts that are not form fields are skipped; a part without headers too', async () => {
    const body =
      part('Content-Type: text/plain', 'no disposition') +
      part('Content-Disposition: attachment; name="a"', 'attachment') +
      part('Content-Disposition: form-data; filename="x.txt"', 'no name') +
      `--${B}\r\n\r\nno headers\r\n` +
      field('kept', 'yes') +
      close;

    expect(await streamed(enc.encode(body), TYPE)).toEqual([['kept', 'yes']]);
  });

  test('a file stream nobody reads is skipped when the next part is asked for', async () => {
    const body =
      part('Content-Disposition: form-data; name="f"; filename="a.bin"', 'x'.repeat(100_000)) +
      field('after', 'ok') +
      close;
    const seen: string[] = [];

    for await (const p of readMultipart(
      chunked(enc.encode(body), Array(50).fill(997)),
      TYPE,
      DEFAULTS,
      undefined,
    ))
      seen.push(p.kind === 'file' ? `file:${p.filename}` : `${p.name}=${p.value}`);

    expect(seen).toEqual(['file:a.bin', 'after=ok']);
  });

  test('a file stream read halfway errors once the iterator moves on', async () => {
    const body =
      part('Content-Disposition: form-data; name="f"; filename="a.bin"', 'x'.repeat(100_000)) +
      field('after', 'ok') +
      close;
    const parts = readMultipart(
      chunked(enc.encode(body), Array(200).fill(500)),
      TYPE,
      DEFAULTS,
      undefined,
    );
    const first = (await parts.next()).value as MultipartPart & { kind: 'file' };
    const reader = first.stream.getReader();

    await reader.read();

    expect((await parts.next()).value).toEqual({ kind: 'field', name: 'after', value: 'ok' });
    await expect(reader.read()).rejects.toThrow('moved on to the next part');
  });

  test('breaking out of the loop cancels the body', async () => {
    let cancelled = false;
    const body = enc.encode(field('a', '1') + field('b', '2'));
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(body);
      },
      cancel() {
        cancelled = true;
      },
    });

    for await (const p of readMultipart(stream, TYPE, DEFAULTS, undefined)) {
      expect(p).toEqual({ kind: 'field', name: 'a', value: '1' });
      break;
    }

    expect(cancelled).toBe(true);
  });

  test('an aborted signal errors the iterator and the file stream, and cancels the body', async () => {
    let cancelled: unknown;
    const controller = new AbortController();
    const head = enc.encode(
      `--${B}\r\nContent-Disposition: form-data; name="f"; filename="a.bin"\r\n\r\nabc`,
    );
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(head);
      },
      cancel(reason) {
        cancelled = reason;
      },
    });
    const parts = readMultipart(stream, TYPE, DEFAULTS, controller.signal);
    const file = (await parts.next()).value as MultipartPart & { kind: 'file' };
    const reader = file.stream.getReader();

    expect(new TextDecoder().decode((await reader.read()).value)).toBe('abc');

    const pending = reader.read();

    controller.abort(new Error('client went away'));

    await expect(pending).rejects.toThrow('client went away');
    await expect(parts.next()).rejects.toThrow('client went away');
    expect(cancelled).toBeInstanceOf(Error);
  });
});

describe('multipart parser: content: true on streamed files', () => {
  const PNG = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52,
  ]);
  const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0]);
  const files = {
    f: UploadedFile({ types: ['image/png'], content: true }),
    many: UploadedFiles({ types: ['*/*'], content: true }),
  };
  const binary = (name: string, filename: string, type: string, content: Uint8Array) =>
    Buffer.concat([
      enc.encode(
        `--${B}\r\nContent-Disposition: form-data; name="${name}"; filename="${filename}"\r\n`,
      ),
      enc.encode(`Content-Type: ${type}\r\n\r\n`),
      content,
      enc.encode('\r\n'),
    ]);

  test('the peeked bytes still come first in the stream, whatever the chunking', async () => {
    const content = Buffer.concat([PNG, crypto.getRandomValues(new Uint8Array(5000))]);
    const body = Buffer.concat([binary('f', 'a.png', 'image/png', content), enc.encode(close)]);

    for (const sizes of [[body.length], Array(body.length).fill(1), Array(300).fill(7)]) {
      expect(await streamed(body, TYPE, sizes, { files })).toEqual([
        ['f', 'FILE', 'a.png', 'image/png', hex(content)],
      ]);
    }

    // A file shorter than the signature window.
    const short = Buffer.concat([
      binary('f', 'b.png', 'image/png', PNG.subarray(0, 8)),
      enc.encode(close),
    ]);

    expect(await streamed(short, TYPE, Array(short.length).fill(1), { files })).toEqual([
      ['f', 'FILE', 'b.png', 'image/png', hex(PNG.subarray(0, 8))],
    ]);
  });

  test.each([
    [
      'bytes of a type the rule refuses',
      binary('f', 'a.png', 'image/png', JPEG),
      "File content is 'image/jpeg', which is not accepted (expected image/png)",
    ],
    [
      'bytes of another type than the one sent',
      binary('many', 'a.png', 'image/png', JPEG),
      "File content is 'image/jpeg', but it was sent as 'image/png'",
    ],
    [
      'an empty file',
      binary('f', 'a.png', 'image/png', new Uint8Array()),
      'File content matches no known type (expected image/png)',
    ],
  ])('%s answer 400', async (_case, filePart, message) => {
    const body = Buffer.concat([filePart, enc.encode(close)]);

    await expect(streamed(body, TYPE, [5, 3, 9], { files })).rejects.toMatchObject({
      status: 400,
      issues: [{ in: 'files', path: expect.any(String), message }],
    });
  });
});

describe('multipart parser: consumers the loop does not await', () => {
  const three = enc.encode(
    ['a', 'b', 'c']
      .map((n) =>
        part(`Content-Disposition: form-data; name="${n}"; filename="${n}.bin"`, n.repeat(4)),
      )
      .join('') + close,
  );
  /** Fails fast if the loop never ends (a hang would otherwise spin the event loop). */
  const guarded = <T>(work: Promise<T>) =>
    Promise.race([work, Bun.sleep(2000).then(() => Promise.reject(new Error('the loop hung')))]);

  type Start = (part: MultipartPart & { kind: 'file' }) => Promise<unknown>;
  const consumers: Array<[string, Start]> = [
    ['new Response(stream).text()', (p) => new Response(p.stream).text()],
    [
      'two pending reader.read() calls',
      (p) => {
        const r = p.stream.getReader();

        return Promise.all([r.read(), r.read()]);
      },
    ],
    ['store() not awaited', (p) => p.store(new MemoryDiskLike(), 'k')],
  ];

  for (const [label, start] of consumers) {
    for (const sizes of [[three.length], [70, three.length]]) {
      test(`${label}, chunks ${sizes.join('+')}: every part comes, the earlier streams error`, async () => {
        const jobs: Promise<unknown>[] = [];
        const seen: string[] = [];

        await guarded(
          (async () => {
            for await (const p of readMultipart(chunked(three, sizes), TYPE, DEFAULTS, undefined)) {
              seen.push(p.name);

              if (p.kind === 'file') jobs.push(start(p));
            }
          })(),
        );

        expect(seen).toEqual(['a', 'b', 'c']);

        for (const result of await Promise.allSettled(jobs)) {
          expect(result).toMatchObject({
            status: 'rejected',
            reason: { name: 'PartSkippedError' },
          });
        }
      }, 5000);
    }
  }

  test('an unread file over maxSize still answers 413', async () => {
    const body = enc.encode(
      part('Content-Disposition: form-data; name="f"; filename="f.bin"', 'x'.repeat(5000)) + close,
    );

    let error: unknown;

    try {
      for await (const _p of readMultipart(
        chunked(body, [100, 100, 9000]),
        TYPE,
        { ...DEFAULTS, files: { f: UploadedFile({ maxSize: 1000 }) } },
        undefined,
      )) {
        // Never read.
      }
    } catch (e) {
      error = e;
    }

    expect(error).toMatchObject({
      status: 413,
      body: { message: "File in 'f' is larger than 1000 bytes" },
    });
  });

  test('saveTo() on a stream read already leaves the file at its path alone', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'bunavel-saveto-'));
    const path = join(dir, 'existing.txt');

    try {
      await writeFile(path, 'keep me');

      const body = enc.encode(
        part('Content-Disposition: form-data; name="f"; filename="f.bin"', 'data') + close,
      );

      for await (const p of readMultipart(
        chunked(body, [body.length]),
        TYPE,
        DEFAULTS,
        undefined,
      )) {
        if (p.kind !== 'file') continue;

        p.stream.getReader();
        await expect(p.saveTo(path)).rejects.toThrow();
      }

      expect(await Bun.file(path).text()).toBe('keep me');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

/** A disk whose write() reads the body as a Response, as the storage disks do. */
class MemoryDiskLike {
  async write(_key: string, data: Response): Promise<number> {
    return (await data.bytes()).byteLength;
  }
}
