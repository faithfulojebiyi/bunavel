import { CR, DASH, LF, MAX_PADDING, SPACE, TAB } from '../multipart.constants';

/**
 * Where a delimiter is: found (with the offset after its line, or the close delimiter), found
 * but undecided until more bytes arrive, or not there.
 */
export type Located =
  | { kind: 'found'; at: number; after: number; close: boolean }
  | { kind: 'partial'; at: number }
  | { kind: 'none' };

/**
 * The first delimiter (`delimiter` is CRLF, `--` and the boundary) in `buf`. One followed by
 * anything but `--` or optional spaces or tabs and CRLF is content (as in Bun's `formData()`),
 * and the search goes on past it.
 */
export function locateDelimiter(buf: Buffer, delimiter: Buffer): Located {
  let from = 0;

  for (;;) {
    const at = buf.indexOf(delimiter, from);

    if (at === -1) return { kind: 'none' };

    const after = followedBy(buf, at + delimiter.length);

    if (after === 'more') return { kind: 'partial', at };

    if (after === 'close') return { kind: 'found', at, after: buf.length, close: true };

    if (after !== 'content') return { kind: 'found', at, after, close: false };

    from = at + 1;
  }
}

/** What follows a delimiter at `i`: the close `--`, the offset after its CRLF, content, or unknown yet. */
function followedBy(buf: Buffer, i: number): 'close' | 'content' | 'more' | number {
  if (buf.length < i + 2) return 'more';

  if (buf[i] === DASH && buf[i + 1] === DASH) return 'close';

  let j = i;

  while (j < buf.length && (buf[j] === SPACE || buf[j] === TAB)) {
    if (++j - i > MAX_PADDING) return 'content';
  }

  if (j + 1 >= buf.length) return 'more';

  return buf[j] === CR && buf[j + 1] === LF ? j + 2 : 'content';
}
