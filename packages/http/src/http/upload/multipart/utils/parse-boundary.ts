import { malformedMultipart } from '../../extract-upload';
import { MAX_BOUNDARY_LENGTH } from '../multipart.constants';
import { parseHeaderParams } from './parse-header-params';

/** RFC 2046 `bchars`: a space may appear, but not last. */
const BOUNDARY = /^[0-9A-Za-z'()+_,\-./:=? ]*[0-9A-Za-z'()+_,\-./:=?]$/;

/**
 * The boundary of a `multipart/form-data` Content-Type, quoted or not. A missing or invalid
 * one (more than 70 characters, characters RFC 2046 doesn't allow) answers 400.
 */
export function parseBoundary(contentType: string | null): string {
  const boundary =
    contentType === null ? undefined : parseHeaderParams(contentType).params.get('boundary');

  if (boundary === undefined || boundary.length > MAX_BOUNDARY_LENGTH || !BOUNDARY.test(boundary))
    throw malformedMultipart();

  return boundary;
}
