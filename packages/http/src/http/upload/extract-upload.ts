import { BadRequestException, PayloadTooLargeException } from '../exceptions/http-exceptions';
import { ValidationException, type ValidationIssue } from '../exceptions/validation.exception';
import { fileIssues, missingIssue } from './file-checks';
import type { FilesSpec, RequestFormData } from './upload.interface';

export const isMultipart = (req: Request): boolean =>
  /^multipart\/form-data\s*(?:;|$)/i.test(req.headers.get('content-type') ?? '');

/** A browser sends an empty file input as a nameless, empty part: treat it as no file. */
const isEmptyPart = (file: File): boolean => file.size === 0 && !file.name;

/**
 * Splits a parsed multipart body into the declared files (validated against their rules) and
 * the text fields (a repeated field becomes an array). Size and count violations answer 413;
 * a missing, unexpected or wrongly typed file answers 400 with every issue listed. The bytes of a
 * `content: true` rule's files are checked afterwards, by `checkContent()`.
 */
export function extractUpload(
  form: RequestFormData,
  spec: FilesSpec,
): { files: Record<string, File | File[] | undefined>; fields: Record<string, unknown> } {
  // No prototype: a field named __proto__ is just a field.
  const fields: Record<string, unknown> = Object.create(null);
  const found = new Map<string, File[]>();
  const issues: ValidationIssue[] = [];

  for (const [name, value] of form) {
    const rule = Object.hasOwn(spec, name) ? spec[name] : undefined;

    if (typeof value === 'string') {
      if (rule) issues.push({ in: 'files', path: name, message: 'Expected a file' });
      else if (Object.hasOwn(fields, name)) {
        const prev = fields[name];

        fields[name] = Array.isArray(prev) ? [...prev, value] : [prev, value];
      } else fields[name] = value;

      continue;
    }

    if (isEmptyPart(value)) continue;

    if (!rule) {
      issues.push({ in: 'files', path: name, message: 'Unexpected file' });
      continue;
    }

    let list = found.get(name);

    if (!list) found.set(name, (list = []));

    if (!rule.many && list.length > 0) {
      // Several files where one is expected: a client mistake, not an oversized request.
      if (list.length === 1)
        issues.push({ in: 'files', path: name, message: 'Only one file is accepted' });

      list.push(value);
      continue;
    }

    list.push(value);

    if (rule.maxCount !== undefined && list.length > rule.maxCount) {
      throw new PayloadTooLargeException({
        message: `At most ${rule.maxCount} files are accepted in '${name}'`,
        field: name,
        maxCount: rule.maxCount,
      });
    }

    if (rule.maxSize !== undefined && value.size > rule.maxSize) {
      throw new PayloadTooLargeException({
        message: `File in '${name}' is larger than ${rule.maxSize} bytes`,
        field: name,
        maxSize: rule.maxSize,
      });
    }

    issues.push(...fileIssues(name, rule, value));
  }

  const files: Record<string, File | File[] | undefined> = {};

  for (const name of Object.keys(spec)) {
    const rule = spec[name]!;
    const list = found.get(name) ?? [];

    const missing = missingIssue(name, rule, list.length);

    if (missing) issues.push(missing);

    files[name] = rule.many ? list : list[0];
  }

  if (issues.length > 0) throw new ValidationException(issues);

  return { files, fields };
}

export const malformedMultipart = () => new BadRequestException('Malformed multipart body');
