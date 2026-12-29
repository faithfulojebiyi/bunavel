import type { ResourceOptions } from '../interfaces/primitive-options.interface';
import { definePrimitive } from './define-primitive';

/**
 * Exposes the method as the MCP resource at a fixed `uri`, called as `({}, ctx)`. It may
 * return a string (text of `mimeType`), bytes (a blob), a ReadResourceResult, or any value
 * (JSON). A NotFoundException answers with the spec's resource-not-found error.
 *
 *   @Resource({ uri: 'config://app', mimeType: 'application/json' })
 *   config() { return this.config.public(); }
 */
export function Resource(options: ResourceOptions) {
  if (typeof options?.uri !== 'string' || !URL.canParse(options.uri))
    throw new TypeError(
      `@Resource() needs { uri }: an absolute URI such as "config://app". Got ${String(options?.uri)}`,
    );

  return definePrimitive('resource', options);
}
