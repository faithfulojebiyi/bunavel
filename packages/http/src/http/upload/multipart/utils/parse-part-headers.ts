import { malformedMultipart } from '../../extract-upload';
import type { PartHeaders } from '../interfaces/part-headers.interface';
import { parseHeaderParams } from './parse-header-params';

const decoder = new TextDecoder();

/**
 * Reads a part's header block (the bytes between the boundary line and the blank line), as
 * UTF-8. A line without a colon, or a folded line (obsolete in HTTP), answers 400. Only
 * Content-Disposition and Content-Type matter; the first of a repeated one wins.
 */
export function parsePartHeaders(block: Uint8Array): PartHeaders {
  const headers: PartHeaders = {
    disposition: undefined,
    name: undefined,
    filename: undefined,
    contentType: undefined,
  };

  if (block.byteLength === 0) return headers;

  let seenDisposition = false;

  for (const line of decoder.decode(block).split('\r\n')) {
    const colon = line.indexOf(':');

    if (colon <= 0 || line[0] === ' ' || line[0] === '\t') throw malformedMultipart();

    const name = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();

    if (name === 'content-disposition' && !seenDisposition) {
      const { type, params } = parseHeaderParams(value);

      seenDisposition = true;
      headers.disposition = type;
      headers.name = params.get('name');
      headers.filename = params.get('filename');
    } else if (name === 'content-type' && headers.contentType === undefined) {
      headers.contentType = value;
    }
  }

  return headers;
}
