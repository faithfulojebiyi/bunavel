import { ValidationException, type ValidationIssue } from '../exceptions/validation.exception';
import { type CheckedFile, essence, typeMatches, typeOfName } from './file-checks';
import type { FilesSpec } from './upload.interface';
import { IDENTIFIABLE_TYPES, SIGNATURE_BYTES, identify } from './utils/file-signatures';

/**
 * Checks the leading bytes of every file under a `content: true` rule: they must identify a type
 * the rule's `types` accepts, and be the type the file was sent as (its `File.type`, and its
 * name's type when Bun knows the extension). Runs on files that passed every other check, and reads only each
 * file's head. Returns undefined when no rule asks for it, so a route without one stays sync.
 */
export function checkContent(
  files: Record<string, File | File[] | undefined>,
  spec: FilesSpec,
): Promise<void> | undefined {
  const checks: Array<Promise<ValidationIssue | undefined>> = [];

  for (const name of Object.keys(spec)) {
    const rule = spec[name]!;
    const value = files[name];

    if (!rule.content || !rule.types || value === undefined) continue;

    for (const file of Array.isArray(value) ? value : [value])
      checks.push(contentIssue(name, file, rule.types));
  }

  if (checks.length === 0) return undefined;

  return Promise.all(checks).then((results) => {
    const issues = results.filter((i) => i !== undefined);

    if (issues.length > 0) throw new ValidationException(issues);
  });
}

async function contentIssue(
  path: string,
  file: File,
  types: readonly string[],
): Promise<ValidationIssue | undefined> {
  return headIssue(path, await file.slice(0, SIGNATURE_BYTES).bytes(), file, types);
}

/**
 * The issue with a file whose first bytes are `head` (up to `SIGNATURE_BYTES`), under a
 * `content: true` rule accepting `types`: shared by buffered files and streamed parts.
 */
export function headIssue(
  path: string,
  head: Uint8Array,
  file: CheckedFile,
  types: readonly string[],
): ValidationIssue | undefined {
  const found = identify(head);

  const expected = types.join(', ');
  const issue = (message: string): ValidationIssue => ({ in: 'files', path, message });

  if (!found.some((type) => types.some((t) => typeMatches(t, type)))) {
    return issue(
      found.length
        ? `File content is '${found[0]}', which is not accepted (expected ${expected})`
        : `File content matches no known type (expected ${expected})`,
    );
  }

  // The bytes are a known format, so the file must have been sent as that format: a GIF sent as
  // image/png, or as text/html, is refused even by */*. No type, or application/octet-stream
  // ("some bytes"), claims nothing.
  for (const claimed of [essence(file.type), typeOfName(file.name)]) {
    if (claimed && claimed !== 'application/octet-stream' && !found.includes(claimed))
      return issue(`File content is '${found[0]}', but it was sent as '${claimed}'`);
  }

  return undefined;
}

/**
 * Throws when `content: true` can't do its job for `types`: none given, or one that no signature
 * identifies (a text type such as `text/csv`, or a family with no known member such as `text/*`).
 */
export function assertIdentifiable(types: readonly string[] | undefined, where: string): void {
  if (!types?.length)
    throw new TypeError(`${where}(): content: true needs types (the types the bytes may be)`);

  for (const type of types) {
    if (![...IDENTIFIABLE_TYPES].some((known) => typeMatches(type, known)))
      throw new TypeError(
        `${where}(): content: true can't check '${type}': no file signature bunavel recognizes identifies it`,
      );
  }
}
