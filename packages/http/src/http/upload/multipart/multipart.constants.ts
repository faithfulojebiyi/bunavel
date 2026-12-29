/** Default `maxParts`: parts of any kind in one body. */
export const DEFAULT_MAX_PARTS = 1000;
/** Default `maxFields`: text fields in one body. */
export const DEFAULT_MAX_FIELDS = 1000;
/** Default `maxFieldsSize`: the bytes of every text field together (they are held in memory). */
export const DEFAULT_MAX_FIELDS_SIZE = 1024 * 1024;
/** Default `maxHeaderSize`: the bytes of one part's header block. */
export const DEFAULT_MAX_HEADER_SIZE = 16 * 1024;

/** RFC 2046: a boundary is 1 to 70 characters. */
export const MAX_BOUNDARY_LENGTH = 70;
/** Transport padding (spaces, tabs) accepted after a delimiter before it counts as content. */
export const MAX_PADDING = 1024;

export const CR = 0x0d;
export const LF = 0x0a;
export const DASH = 0x2d;
export const SPACE = 0x20;
export const TAB = 0x09;

/** Ends a header block. */
export const HEADER_END = Buffer.from('\r\n\r\n');

/** File name extensions Bun always types from the name, whatever the part's Content-Type says. */
export const ACTIVE_CONTENT_EXTENSIONS: ReadonlySet<string> = new Set([
  '.html',
  '.htm',
  '.shtml',
  '.xhtml',
  '.xht',
  '.svg',
  '.svgz',
  '.xml',
  '.xsl',
  '.xslt',
  '.js',
  '.mjs',
  '.cjs',
]);
