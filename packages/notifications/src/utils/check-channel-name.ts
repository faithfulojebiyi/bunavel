import { renderMethod } from './render-method';

/**
 * Why `name` can't be a channel name, or undefined when it can. Its render method
 * (`to<Name>()`) must be a name of its own: not one every object has (`toString` for `string`,
 * `toLocaleString`, `valueOf`...), not the `toChannel()` fallback (`channel`), and not bare `to`.
 */
export function channelNameProblem(name: string): string | undefined {
  const method = renderMethod(name);

  if (method === 'to') return 'it needs a letter or digit';

  if (method === 'toChannel') return 'its render method would be toChannel(), the fallback';

  if (method in Object.prototype || name in Object.prototype)
    return `its render method ${method}() is one every object has`;

  return undefined;
}
