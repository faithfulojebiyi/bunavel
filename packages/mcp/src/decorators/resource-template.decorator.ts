import type { ResourceTemplateOptions } from '../interfaces/primitive-options.interface';
import { UriTemplate } from '../utils/uri-template';
import { definePrimitive } from './define-primitive';

/**
 * Exposes the method as the resources an RFC 6570 `uriTemplate` matches, called as
 * `(variables, ctx)` with the URI being read as `ctx.uri`. Returns what @Resource() does.
 *
 *   @ResourceTemplate({ uriTemplate: 'notes://{id}', mimeType: 'text/plain' })
 *   note({ id }: { id: string }) { return this.notes.get(id); }
 */
export function ResourceTemplate(options: ResourceTemplateOptions) {
  try {
    void new UriTemplate(options?.uriTemplate).variableNames;
  } catch (error) {
    throw new TypeError(
      `@ResourceTemplate() needs { uriTemplate }: an RFC 6570 template such as "notes://{id}" (${(error as Error).message})`,
      { cause: error },
    );
  }

  return definePrimitive('resource-template', options);
}
