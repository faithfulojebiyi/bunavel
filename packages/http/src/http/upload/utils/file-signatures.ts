/**
 * File signatures (magic numbers): the leading bytes that identify a binary format. Text formats
 * (`text/plain`, `text/csv`, `application/json`, `image/svg+xml`...) have none, so they can't be
 * identified here.
 */

/** How many leading bytes `identify()` looks at. Every signature below fits in them. */
export const SIGNATURE_BYTES = 64;

/** Types a ZIP container carries: their bytes are a ZIP, which proves nothing more. */
const ZIP_CONTAINERS = [
  'application/zip',
  'application/x-zip-compressed',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.oasis.opendocument.text',
  'application/vnd.oasis.opendocument.spreadsheet',
  'application/vnd.oasis.opendocument.presentation',
  'application/epub+zip',
  'application/java-archive',
] as const;

/**
 * What a generic MP4 brand may hold: video or audio only. An `.m4a` or `.m4v` often names one of
 * these brands rather than its own.
 */
const MP4 = ['video/mp4', 'audio/mp4', 'audio/x-m4a', 'audio/m4a', 'video/x-m4v'];

/** ISO base media (`ftyp` box) brands: AVIF, HEIC/HEIF, MP4, M4A, MOV, 3GP. */
const BRANDS: Record<string, readonly string[]> = {
  avif: ['image/avif'],
  avis: ['image/avif'],
  heic: ['image/heic'],
  heix: ['image/heic'],
  heim: ['image/heic'],
  heis: ['image/heic'],
  hevc: ['image/heic'],
  hevx: ['image/heic'],
  mif1: ['image/heif'],
  msf1: ['image/heif'],
  isom: MP4,
  iso2: MP4,
  iso3: MP4,
  iso4: MP4,
  iso5: MP4,
  iso6: MP4,
  mp41: MP4,
  mp42: MP4,
  avc1: MP4,
  dash: MP4,
  mmp4: MP4,
  'M4V ': ['video/mp4', 'video/x-m4v'],
  M4VH: ['video/mp4', 'video/x-m4v'],
  M4VP: ['video/mp4', 'video/x-m4v'],
  'M4A ': ['audio/mp4', 'audio/x-m4a', 'audio/m4a'],
  'M4B ': ['audio/mp4', 'audio/x-m4a', 'audio/m4a'],
  'qt  ': ['video/quicktime'],
  '3gp4': ['video/3gpp', 'audio/3gpp'],
  '3gp5': ['video/3gpp', 'audio/3gpp'],
  '3gp6': ['video/3gpp', 'audio/3gpp'],
  '3gp7': ['video/3gpp', 'audio/3gpp'],
  '3ge6': ['video/3gpp', 'audio/3gpp'],
  '3gg6': ['video/3gpp', 'audio/3gpp'],
  '3gr6': ['video/3gpp', 'audio/3gpp'],
  '3gs6': ['video/3gpp', 'audio/3gpp'],
  '3g2a': ['video/3gpp2', 'audio/3gpp2'],
  '3g2b': ['video/3gpp2', 'audio/3gpp2'],
  '3g2c': ['video/3gpp2', 'audio/3gpp2'],
};

interface Signature {
  /** The types these bytes identify, with the aliases clients and Bun use for them. */
  readonly types: readonly string[];
  readonly matches: (head: Uint8Array) => boolean;
}

const ascii = (head: Uint8Array, start: number, length: number): string =>
  String.fromCharCode(...head.subarray(start, start + length));

/** `head` holds `bytes` at `offset`: numbers are bytes, strings ASCII. */
function at(head: Uint8Array, offset: number, ...bytes: Array<number | string>): boolean {
  const flat = bytes.flatMap((b) =>
    typeof b === 'string' ? [...b].map((c) => c.charCodeAt(0)) : b,
  );

  return head.length >= offset + flat.length && flat.every((b, i) => head[offset + i] === b);
}

/** A BMP's DIB header size (bytes 14-17), one of the sizes the format defines. */
const DIB_SIZES = new Set([12, 16, 40, 52, 56, 64, 108, 124]);

/**
 * An MPEG audio frame header (MP3 without an ID3 tag): 11 sync bits, a version other than
 * reserved, layer III or II (layer I, rare, would let a UTF-16LE byte order mark `FF FE` pass), a
 * bitrate index other than free (0) or bad (15), a sample rate other than reserved, an emphasis
 * other than reserved. Only four bytes: a weaker signal than any other here.
 */
function mpegFrame(head: Uint8Array): boolean {
  if (head.length < 4 || head[0] !== 0xff || (head[1]! & 0xe0) !== 0xe0) return false;

  const version = (head[1]! >> 3) & 0b11;
  const layer = (head[1]! >> 1) & 0b11;
  const bitrate = head[2]! >> 4;
  const sampleRate = (head[2]! >> 2) & 0b11;

  return (
    version !== 0b01 &&
    (layer === 0b01 || layer === 0b10) &&
    bitrate !== 0 &&
    bitrate !== 0b1111 &&
    sampleRate !== 0b11 &&
    (head[3]! & 0b11) !== 0b10
  );
}

const SIGNATURES: readonly Signature[] = [
  { types: ['image/png', 'image/x-png'], matches: (h) => at(h, 0, 0x89, 'PNG\r\n', 0x1a, '\n') },
  { types: ['image/jpeg', 'image/jpg', 'image/pjpeg'], matches: (h) => at(h, 0, 0xff, 0xd8, 0xff) },
  { types: ['image/gif'], matches: (h) => at(h, 0, 'GIF87a') || at(h, 0, 'GIF89a') },
  { types: ['image/webp'], matches: (h) => at(h, 0, 'RIFF') && at(h, 8, 'WEBP') },
  {
    types: ['image/bmp', 'image/x-ms-bmp', 'image/x-bmp'],
    matches: (h) =>
      at(h, 0, 'BM') &&
      h.length >= 18 &&
      DIB_SIZES.has(new DataView(h.buffer, h.byteOffset).getUint32(14, true)),
  },
  { types: ['image/tiff'], matches: (h) => at(h, 0, 'II*', 0) || at(h, 0, 'MM', 0, '*') },
  {
    types: ['image/x-icon', 'image/vnd.microsoft.icon'],
    matches: (h) => at(h, 0, 0, 0, 1, 0) && h.length >= 6 && (h[4]! | h[5]!) !== 0,
  },
  { types: ['application/pdf'], matches: (h) => at(h, 0, '%PDF-') },
  {
    types: ZIP_CONTAINERS,
    matches: (h) => at(h, 0, 'PK', 3, 4) || at(h, 0, 'PK', 5, 6),
  },
  { types: ['application/gzip', 'application/x-gzip'], matches: (h) => at(h, 0, 0x1f, 0x8b, 8) },
  { types: ['audio/mpeg', 'audio/mp3'], matches: (h) => at(h, 0, 'ID3') || mpegFrame(h) },
  {
    types: ['video/webm', 'audio/webm'],
    matches: (h) => at(h, 0, 0x1a, 0x45, 0xdf, 0xa3) && ascii(h, 4, h.length).includes('webm'),
  },
  {
    types: ['video/x-matroska', 'audio/x-matroska'],
    matches: (h) => at(h, 0, 0x1a, 0x45, 0xdf, 0xa3) && ascii(h, 4, h.length).includes('matroska'),
  },
  {
    types: ['audio/ogg', 'video/ogg', 'application/ogg', 'audio/opus'],
    matches: (h) => at(h, 0, 'OggS'),
  },
  {
    types: ['audio/wav', 'audio/x-wav', 'audio/wave', 'audio/vnd.wave'],
    matches: (h) => at(h, 0, 'RIFF') && at(h, 8, 'WAVE'),
  },
  { types: ['audio/flac', 'audio/x-flac'], matches: (h) => at(h, 0, 'fLaC') },
  {
    types: ['font/woff', 'application/font-woff', 'application/x-font-woff'],
    matches: (h) => at(h, 0, 'wOFF'),
  },
  { types: ['font/woff2'], matches: (h) => at(h, 0, 'wOF2') },
];

/**
 * The types an ISO base media file's brands identify: the major brand's first, then those of the
 * compatible brands in the head (a HEIC file may name `mif1` first and `heic` after it). Undefined
 * when the head has no `ftyp` box; empty when it has one but names no known brand.
 */
function ftypTypes(head: Uint8Array): readonly string[] | undefined {
  if (!at(head, 4, 'ftyp')) return undefined;

  if (head.length < 12) return [];

  const types = new Set(BRANDS[ascii(head, 8, 4)]);
  const boxEnd = Math.min(head.length, new DataView(head.buffer, head.byteOffset).getUint32(0));

  for (let i = 16; i + 4 <= boxEnd; i += 4)
    for (const t of BRANDS[ascii(head, i, 4)] ?? []) types.add(t);

  return [...types];
}

/** Every type some signature can identify. */
export const IDENTIFIABLE_TYPES: ReadonlySet<string> = new Set([
  ...SIGNATURES.flatMap((s) => s.types),
  ...Object.values(BRANDS).flat(),
]);

/**
 * The types a file's leading bytes identify, the most specific first: empty when they match no
 * known signature.
 */
export function identify(head: Uint8Array): readonly string[] {
  // An ISO base media file is only ever what its brands say: never a match for a table entry.
  return ftypTypes(head) ?? SIGNATURES.find((s) => s.matches(head))?.types ?? [];
}
