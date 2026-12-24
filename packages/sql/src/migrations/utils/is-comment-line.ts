/**
 * Whether `line` holds only comments and blanks: `-- …` and `/* … *\/` comments, the latter
 * across lines. `state.inBlock` carries an open block comment to the next line.
 */
export function isCommentLine(line: string, state: { inBlock: boolean }): boolean {
  let i = 0;

  while (i < line.length) {
    if (state.inBlock) {
      const end = line.indexOf('*/', i);

      if (end === -1) return true;

      state.inBlock = false;
      i = end + 2;
      continue;
    }

    const c = line[i]!;

    if (c === ' ' || c === '\t') i++;
    else if (line.startsWith('--', i)) return true;
    else if (line.startsWith('/*', i)) {
      state.inBlock = true;
      i += 2;
    } else return false;
  }

  return true;
}
