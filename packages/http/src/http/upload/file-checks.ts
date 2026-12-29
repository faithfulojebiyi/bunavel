import type { ValidationIssue } from '../exceptions/validation.exception';
import { extensionOf } from './random-filename';
import type { FileRule } from './upload.interface';

/** A file as the checks see it: a Bun `File`, or a streamed part's name and type. */
export interface CheckedFile {
  readonly name: string;
  readonly type: string;
}

/** The type and extension issues `rule` finds with `file` (none when it passes). */
export function fileIssues(field: string, rule: FileRule, file: CheckedFile): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const refused = rule.types && refusedType(rule.types, file);

  if (refused !== undefined) {
    issues.push({
      in: 'files',
      path: field,
      message: `File type '${refused || 'unknown'}' is not accepted (expected ${rule.types!.join(', ')})`,
    });
  }

  if (rule.extensions && !rule.extensions.includes(extensionOf(file.name))) {
    issues.push({
      in: 'files',
      path: field,
      message: `File extension '${extensionOf(file.name) || 'none'}' is not accepted (expected ${rule.extensions.join(', ')})`,
    });
  }

  return issues;
}

/** The issue with `count` files under `field` being too few for `rule`, if any. */
export function missingIssue(
  field: string,
  rule: FileRule,
  count: number,
): ValidationIssue | undefined {
  if (count >= rule.minCount && (rule.many || rule.optional || count > 0)) return undefined;

  return {
    in: 'files',
    path: field,
    message: rule.many ? `At least ${rule.minCount} file(s) required` : 'File is required',
  };
}

export const essence = (type: string): string => type.split(';', 1)[0]!.trim().toLowerCase();

/** The essence of `name`'s extension's type (`x.pdf`: application/pdf); '' when Bun doesn't know it. */
export const typeOfName = (name: string): string => essence(typeOfExtension(name));

/** What may be looked up as an extension: Bun.file() throws ENAMETOOLONG on a huge one. */
const LOOKUP_EXTENSION = /^\.[a-z0-9]{1,16}$/i;

/**
 * The type Bun gives a file name's extension, parameters included (`x.txt`:
 * `text/plain;charset=utf-8`); '' for no extension or one it doesn't know.
 */
export function typeOfExtension(name: string): string {
  const ext = extensionOf(name);
  const type = LOOKUP_EXTENSION.test(ext) ? Bun.file(`x${ext}`).type : '';

  return essence(type) === 'application/octet-stream' ? '' : type;
}

/**
 * The type `types` refuses for `file`, if any: the one the client claims (`File.type`, which
 * Bun takes from the part's Content-Type), and the name's own type when its extension is known,
 * must both match. So `x.pdf` sent as `image/png` is refused by `image/*`.
 */
function refusedType(types: readonly string[], file: CheckedFile): string | undefined {
  const accepted = (type: string) => types.some((t) => typeMatches(t, type));

  if (!accepted(file.type)) return essence(file.type);

  const byName = typeOfName(file.name);

  return byName && !accepted(byName) ? byName : undefined;
}

export function typeMatches(pattern: string, type: string): boolean {
  if (pattern === '*/*') return true;

  const actual = essence(type);

  if (actual === '') return false;

  if (pattern.endsWith('/*')) return actual.startsWith(pattern.slice(0, -1));

  return actual === pattern;
}
