import type { SqlMigrationText } from '../interfaces/sql-migration-text.interface';
import {
  SQL_NEAR_NO_TRANSACTION,
  SQL_NEAR_SECTION,
  SQL_NO_TRANSACTION,
  SQL_SECTION,
} from '../migrations.constants';
import { isCommentLine } from './is-comment-line';

/** The error for a directive line in the wrong place or spelled almost right. */
function directiveError(at: string, line: string, header: boolean): Error {
  if (!header)
    return new Error(
      `${at}: "-- transaction: false" goes in the header, before "-- up" and any statement`,
    );

  if (/:\s*(true|on|yes|1)\s*$/i.test(line))
    return new Error(`${at}: a transaction is the default; remove the line`);

  return new Error(
    `${at} looks like a directive: write it exactly "-- transaction: false", lowercase, from the first column, alone on its line`,
  );
}

/**
 * The parts of a `.sql` migration: the statements after a `-- up` line and after a `-- down`
 * line, and whether a `-- transaction: false` line takes it out of a transaction.
 *
 * A marker is a whole line from the first column, lowercase. A line that is almost one
 * (`-- Down`, `--down`, indented) throws, naming the line: read as a comment, it would run the
 * down statements with the up ones. The directive goes in the header (the `--` and `/* *\/`
 * comments and blank lines before the first marker or statement); there, or spelled almost
 * right (`-- transaction:false`), anywhere else it throws. A file without markers is all `up`,
 * with no `down`.
 */
export function parseSqlMigration(text: string): SqlMigrationText {
  const sections: Record<'up' | 'down', string[] | undefined> = { up: undefined, down: undefined };
  const all: string[] = [];
  const comments = { inBlock: false };
  let current: string[] | undefined;
  let transaction = true;
  let header = true;
  let statementFirst = false;

  text.split('\n').forEach((raw, index) => {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    const at = `line ${index + 1} (${JSON.stringify(line)})`;
    const marker = SQL_SECTION.exec(line)?.[1] as 'up' | 'down' | undefined;

    if (marker) {
      if (sections[marker]) throw new Error(`${at}: a second "-- ${marker}" line`);

      if (statementFirst) throw new Error(`${at}: statements before the "-- up" line`);

      current = sections[marker] = [];
      header = false;

      return;
    }

    const near = SQL_NEAR_SECTION.exec(line)?.[1]?.toLowerCase();

    if (near)
      throw new Error(
        `${at} looks like a section marker: write it exactly "-- ${near}", lowercase, from the first column, alone on its line`,
      );

    // Inside a block comment the directive is commented out: the line is just comment text.
    const directive = !comments.inBlock;
    const strict = directive && SQL_NO_TRANSACTION.test(line);

    if (strict && header) {
      transaction = false;

      return;
    }

    if (strict || (directive && SQL_NEAR_NO_TRANSACTION.test(line)))
      throw directiveError(at, line, header);

    if (header && !isCommentLine(line, comments)) {
      header = false;
      statementFirst = current === undefined;
    }

    current?.push(line);
    all.push(line);
  });

  if (!sections.up && !sections.down)
    return { up: all.join('\n').trim(), down: undefined, transaction };

  if (!sections.up) throw new Error('a "-- down" section but no "-- up" one');

  return {
    up: sections.up.join('\n').trim(),
    down: sections.down?.join('\n').trim(),
    transaction,
  };
}
