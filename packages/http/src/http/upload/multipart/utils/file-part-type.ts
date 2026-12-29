import { essence, typeOfExtension } from '../../file-checks';
import { extensionOf } from '../../random-filename';
import { ACTIVE_CONTENT_EXTENSIONS } from '../multipart.constants';

/** A Blob type as the File API keeps it: lowercased ASCII, '' when anything else is in it. */
const blobType = (type: string): string => {
  const trimmed = type.trim();

  return /^[\x20-\x7e]*$/.test(trimmed) ? trimmed.toLowerCase() : '';
};

/**
 * The type Bun's `formData()` gives a file part, so streamed files pass the same `types` checks:
 * the part's Content-Type, or the name's extension's when the client sends none (or
 * `application/octet-stream`), and always the extension's for active content (`.html`, `.svg`).
 */
export function filePartType(contentType: string | undefined, filename: string): string {
  const sent = contentType === undefined ? '' : blobType(contentType);

  if (ACTIVE_CONTENT_EXTENSIONS.has(extensionOf(filename)))
    return typeOfExtension(filename) || sent;

  if (sent === '' || essence(sent) === 'application/octet-stream')
    return typeOfExtension(filename) || sent;

  return sent;
}
