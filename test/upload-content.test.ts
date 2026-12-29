import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import {
  Bunavel,
  Controller,
  Module,
  Post,
  UploadedFile,
  UploadedFiles,
  type Application,
  type Ctx,
} from 'bunavel';

const bytes = (...parts: Array<number[] | string>) =>
  new Uint8Array(
    parts.flatMap((p) => (typeof p === 'string' ? [...p].map((c) => c.charCodeAt(0)) : p)),
  );

const PNG = bytes([0x89], 'PNG\r\n', [0x1a], '\n', [0, 0, 0, 13], 'IHDR');
const JPEG = bytes([0xff, 0xd8, 0xff, 0xe0, 0, 16], 'JFIF', [0]);
const GIF = bytes('GIF89a', [1, 0, 1, 0]);
const WEBP = bytes('RIFF', [0, 0, 0, 0], 'WEBPVP8 ');
const PDF = bytes('%PDF-1.7\n');
const ZIP = bytes('PK', [3, 4, 20, 0, 0, 0]);
const MP4 = bytes([0, 0, 0, 24], 'ftypisom', [0, 0, 2, 0], 'isomiso2');
const HEIC = bytes([0, 0, 0, 24], 'ftypheic', [0, 0, 0, 0], 'mif1heic');
const AVIF = bytes([0, 0, 0, 28], 'ftypavif', [0, 0, 0, 0], 'avifmif1miaf');
const BMP = bytes('BM', [0, 0, 0, 0, 0, 0, 0, 0, 54, 0, 0, 0, 40, 0, 0, 0]);
const TIFF = bytes('II*', [0, 8, 0, 0, 0]);
const MP3 = bytes('ID3', [4, 0, 0]);
const MP3_FRAME = bytes([0xff, 0xfb, 0x90, 0x64]);
const WEBM = bytes([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 1, 0x42, 0x82, 0x84], 'webm');
const WAV = bytes('RIFF', [0, 0, 0, 0], 'WAVEfmt ');
const FLAC = bytes('fLaC', [0, 0, 0, 34]);
const WOFF2 = bytes('wOF2', [0, 1, 0, 0]);

const ImageFiles = { f: UploadedFile({ types: ['image/png', 'image/jpeg'], content: true }) };
const PngOnly = { f: UploadedFile({ types: ['image/png'], content: true }) };
const Documents = {
  f: UploadedFile({
    types: [
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ],
    content: true,
  }),
};
const Photos = { photos: UploadedFiles({ types: ['image/*'], content: true, maxCount: 5 }) };
const Media = {
  f: UploadedFile({
    types: ['image/*', 'video/*', 'audio/*', 'font/woff2', 'application/zip'],
    content: true,
  }),
};
const Unchecked = { f: UploadedFile({ types: ['image/png'] }) };
const Anything = { f: UploadedFile({ types: ['*/*'], content: true }) };

@Controller('/c')
class ContentController {
  @Post('/image', { files: ImageFiles })
  image(ctx: Ctx<'/image', { files: typeof ImageFiles }>) {
    return { name: ctx.files.f.name };
  }

  @Post('/png', { files: PngOnly })
  png(ctx: Ctx<'/png', { files: typeof PngOnly }>) {
    return { name: ctx.files.f.name };
  }

  @Post('/doc', { files: Documents })
  doc(ctx: Ctx<'/doc', { files: typeof Documents }>) {
    return { name: ctx.files.f.name };
  }

  @Post('/photos', { files: Photos })
  photos(ctx: Ctx<'/photos', { files: typeof Photos }>) {
    return { count: ctx.files.photos.length };
  }

  @Post('/media', { files: Media })
  media(ctx: Ctx<'/media', { files: typeof Media }>) {
    return { type: ctx.files.f.type };
  }

  @Post('/anything', { files: Anything })
  anything(ctx: Ctx<'/anything', { files: typeof Anything }>) {
    return { type: ctx.files.f.type };
  }

  @Post('/unchecked', { files: Unchecked })
  unchecked(ctx: Ctx<'/unchecked', { files: typeof Unchecked }>) {
    return { name: ctx.files.f.name };
  }
}

@Module({ controllers: [ContentController] })
class AppModule {}

let app: Application;

beforeAll(async () => {
  app = await Bunavel.create(AppModule);
});
afterAll(() => app.close());

type ErrorBody = { issues: Array<{ in: string; path: string; message: string }> };

const send = (path: string, entries: Array<[string, Blob | Uint8Array, string, string]>) => {
  const fd = new FormData();

  for (const [field, content, name, type] of entries)
    fd.append(field, new File([content], name, { type }));

  return app.handle(path, { method: 'POST', body: fd });
};

describe('content: true', () => {
  test('accepts files whose bytes are an accepted type', async () => {
    expect((await send('/c/image', [['f', PNG, 'a.png', 'image/png']])).status).toBe(200);
    expect((await send('/c/image', [['f', JPEG, 'a.jpg', 'image/jpeg']])).status).toBe(200);
    expect((await send('/c/doc', [['f', PDF, 'a.pdf', 'application/pdf']])).status).toBe(200);
  });

  test('recognizes each signature', async () => {
    for (const [content, name, type] of [
      [GIF, 'a.gif', 'image/gif'],
      [WEBP, 'a.webp', 'image/webp'],
      [HEIC, 'a.heic', 'image/heic'],
      [AVIF, 'a.avif', 'image/avif'],
      [BMP, 'a.bmp', 'image/x-ms-bmp'],
      [TIFF, 'a.tiff', 'image/tiff'],
      [MP4, 'a.mp4', 'video/mp4'],
      [WEBM, 'a.webm', 'video/webm'],
      [MP3, 'a.mp3', 'audio/mpeg'],
      [MP3_FRAME, 'b.mp3', 'audio/mpeg'],
      [WAV, 'a.wav', 'audio/x-wav'],
      [FLAC, 'a.flac', 'audio/x-flac'],
      [WOFF2, 'a.woff2', 'font/woff2'],
      [ZIP, 'a.zip', 'application/zip'],
    ] as const) {
      const res = await send('/c/media', [['f', content, name, type]]);

      expect({ name, status: res.status }).toEqual({ name, status: 200 });
    }
  });

  test('refuses a .png sent as image/png whose bytes are a JPEG', async () => {
    const res = await send('/c/png', [['f', JPEG, 'a.png', 'image/png']]);

    expect(res.status).toBe(400);
    expect(((await res.json()) as ErrorBody).issues).toEqual([
      {
        in: 'files',
        path: 'f',
        message: "File content is 'image/jpeg', which is not accepted (expected image/png)",
      },
    ]);
    // Without content: true the same file passes: only the claim and the name are checked.
    expect((await send('/c/unchecked', [['f', JPEG, 'a.png', 'image/png']])).status).toBe(200);
  });

  test('refuses text renamed to .png', async () => {
    const res = await send('/c/image', [['f', bytes('hello, world'), 'a.png', 'image/png']]);

    expect(res.status).toBe(400);
    expect(((await res.json()) as ErrorBody).issues[0]!.message).toBe(
      'File content matches no known type (expected image/png, image/jpeg)',
    );
  });

  test('refuses a file shorter than the signature, or empty', async () => {
    for (const content of [PNG.subarray(0, 4), new Uint8Array(0)]) {
      const res = await send('/c/png', [['f', content, 'a.png', 'image/png']]);

      expect(res.status).toBe(400);
    }
  });

  test('a ZIP passes for a ZIP-based office type; other bytes do not', async () => {
    const docx = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

    expect((await send('/c/doc', [['f', ZIP, 'a.docx', docx]])).status).toBe(200);
    expect((await send('/c/doc', [['f', PNG, 'a.docx', docx]])).status).toBe(400);
  });

  test('reads only the head: a large file with a valid signature passes', async () => {
    const big = new Blob([PNG, new Uint8Array(8 * 1024 * 1024)]);
    const res = await send('/c/png', [['f', big, 'big.png', 'image/png']]);

    expect(res.status).toBe(200);
    // A valid signature anywhere but the start doesn't count.
    const late = new Blob([new Uint8Array(1024), PNG]);

    expect((await send('/c/png', [['f', late, 'late.png', 'image/png']])).status).toBe(400);
  });

  test('checks every file and lists every mismatch', async () => {
    const ok = await send('/c/photos', [
      ['photos', PNG, 'a.png', 'image/png'],
      ['photos', GIF, 'b.gif', 'image/gif'],
    ]);

    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ count: 2 });

    const bad = await send('/c/photos', [
      ['photos', PNG, 'a.png', 'image/png'],
      ['photos', PDF, 'b.png', 'image/png'],
      ['photos', bytes('text'), 'c.png', 'image/png'],
    ]);

    expect(bad.status).toBe(400);
    expect(((await bad.json()) as ErrorBody).issues.map((i) => i.message)).toEqual([
      "File content is 'application/pdf', which is not accepted (expected image/*)",
      'File content matches no known type (expected image/*)',
    ]);
  });

  test('the bytes must be the type the file was sent as, when that type has a signature', async () => {
    // A GIF is an image, but not the PNG it claims to be.
    const claimed = await send('/c/photos', [['photos', GIF, 'x.png', 'image/png']]);

    expect(claimed.status).toBe(400);
    expect(((await claimed.json()) as ErrorBody).issues).toEqual([
      {
        in: 'files',
        path: 'photos',
        message: "File content is 'image/gif', but it was sent as 'image/png'",
      },
    ]);

    // The name's type counts too: a GIF sent as image/gif but named x.jpg.
    const named = await send('/c/photos', [['photos', GIF, 'x.jpg', 'image/gif']]);

    expect(((await named.json()) as ErrorBody).issues[0]!.message).toBe(
      "File content is 'image/gif', but it was sent as 'image/jpeg'",
    );

    // Aliases match: Bun types x.bmp as image/x-ms-bmp, a BMP sent as image/bmp passes.
    expect((await send('/c/photos', [['photos', BMP, 'x.bmp', 'image/bmp']])).status).toBe(200);
    // A HEIC naming mif1 first and heic after it is still a HEIC.
    const mif1 = bytes([0, 0, 0, 24], 'ftypmif1', [0, 0, 0, 0], 'mif1heic');

    expect((await send('/c/photos', [['photos', mif1, 'x.heic', 'image/heic']])).status).toBe(200);

    // ZIP bytes match a ZIP-based type the file was sent as.
    const docx = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

    expect((await send('/c/doc', [['f', ZIP, 'a.docx', docx]])).status).toBe(200);

    // A claim no signature identifies is left to the type check: an extension Bun doesn't know.
    expect((await send('/c/photos', [['photos', GIF, 'x.zzz', 'image/gif']])).status).toBe(200);
  });

  test('a file refused by an earlier check reports only that check', async () => {
    const res = await send('/c/png', [['f', JPEG, 'a.png', 'text/plain']]);

    expect(res.status).toBe(400);
    expect(((await res.json()) as ErrorBody).issues.map((i) => i.message)).toEqual([
      "File type 'text/plain' is not accepted (expected image/png)",
    ]);
  });

  test('generic MP4 brands pass as .m4a, .m4v and .mp4; 3GP brands as .3gp', async () => {
    const ftyp = (major: string, ...compatible: string[]) =>
      bytes([0, 0, 0, 16 + compatible.length * 4], 'ftyp', major, [0, 0, 0, 0], ...compatible);

    for (const [content, name, type] of [
      [ftyp('dash', 'iso6', 'mp41'), 'a.m4a', 'audio/mp4'],
      [ftyp('mp42', 'isom', 'mp42'), 'b.m4a', 'audio/x-m4a'],
      [ftyp('mp42', 'isom', 'iso2', 'avc1', 'mp41'), 'a.m4v', 'video/x-m4v'],
      [ftyp('isom', 'isom', 'iso2'), 'a.mp4', 'video/mp4'],
      [ftyp('3gp7', 'isom', '3gp7'), 'a.3gp', 'video/3gpp'],
      [ftyp('3gs6', '3gs6'), 'b.3gp', 'video/3gpp'],
    ] as const) {
      const res = await send('/c/media', [['f', content, name, type]]);

      expect({ name, status: res.status }).toEqual({ name, status: 200 });
    }

    // An ftyp box naming no known brand is unknown, never another table entry.
    const unknown = bytes([0, 0, 1, 0], 'ftypzzzz', [0, 0, 0, 0], 'yyyy');

    expect(
      (await send('/c/anything', [['f', unknown, 'a.bin', 'application/octet-stream']])).status,
    ).toBe(400);
  });

  test('MP3 frame sync rejects look-alike bytes', async () => {
    for (const content of [
      bytes([0xff, 0xfe], 'h', [0], 'i', [0]), // UTF-16LE text with a byte order mark
      bytes([0xff, 0xff, 0xff, 0xff]),
      bytes([0xff, 0xfb, 0xf0, 0x00]), // bad bitrate index
      bytes([0xff, 0xfb, 0x0c, 0x00]), // free bitrate, reserved sample rate
      bytes([0xff, 0xfb, 0x90]), // too short for a frame header
    ]) {
      expect((await send('/c/media', [['f', content, 'a.mp3', 'audio/mpeg']])).status).toBe(400);
    }
  });

  test('bytes of a known format refuse any other claim, even one with no signature', async () => {
    // A GIF/HTML polyglot: */* accepts any known format, but not one sent as text/html.
    const polyglot = bytes('GIF89a<script>alert(1)</script>');
    const html = await send('/c/anything', [['f', polyglot, 'evil.html', 'text/html']]);

    expect(html.status).toBe(400);
    expect(((await html.json()) as ErrorBody).issues[0]!.message).toBe(
      "File content is 'image/gif', but it was sent as 'text/html'",
    );
    // PNG bytes named x.svg (Bun types it image/svg+xml from the name).
    const svg = await send('/c/photos', [['photos', PNG, 'x.svg', 'image/svg+xml']]);

    expect(((await svg.json()) as ErrorBody).issues[0]!.message).toBe(
      "File content is 'image/png', but it was sent as 'image/svg+xml'",
    );
    // image/jpg is an alias of image/jpeg, not a claim GIF bytes satisfy.
    expect((await send('/c/photos', [['photos', JPEG, 'a', 'image/jpg']])).status).toBe(200);
    expect((await send('/c/photos', [['photos', GIF, 'a', 'image/jpg']])).status).toBe(400);
    // application/octet-stream claims nothing: the bytes decide.
    const octet = await send('/c/anything', [['f', GIF, 'blob', 'application/octet-stream']]);

    expect(octet.status).toBe(200);
  });

  test('declaring content without identifiable types throws', () => {
    expect(() => UploadedFile({ content: true })).toThrow('content: true needs types');
    expect(() => UploadedFiles({ content: true, types: [] })).toThrow('content: true needs types');
    expect(() => UploadedFile({ content: true, types: ['text/csv'] })).toThrow(
      "can't check 'text/csv'",
    );
    expect(() => UploadedFile({ content: true, types: ['image/png', 'image/svg+xml'] })).toThrow(
      "can't check 'image/svg+xml'",
    );
    expect(() => UploadedFile({ content: true, types: ['text/*'] })).toThrow(
      "can't check 'text/*'",
    );
    expect(() => UploadedFile({ content: true, types: ['application/json'] })).toThrow(
      "can't check 'application/json'",
    );
    expect(() => UploadedFile({ content: true, types: ['audio/aac'] })).toThrow(
      'no file signature bunavel recognizes',
    );
    // A family with known members, and the full wildcard, are fine.
    expect(UploadedFile({ content: true, types: ['image/*'] }).content).toBe(true);
    expect(UploadedFile({ content: true, types: ['*/*'] }).content).toBe(true);
    expect(UploadedFile({ types: ['text/csv'] }).content).toBe(false);
  });
});
