import { ownList, readMeta } from '@bunavel/core/internal';
import type { McpPrimitiveDef } from '../interfaces/primitive-options.interface';
import { MCP_PRIMITIVES } from '../mcp.constants';

type MethodDecorator = (value: Function, ctx: ClassMethodDecoratorContext) => void;

const NAMES: Record<McpPrimitiveDef['kind'], string> = {
  tool: '@Tool()',
  resource: '@Resource()',
  'resource-template': '@ResourceTemplate()',
  prompt: '@Prompt()',
};

/** The method names each class's own decorators declared (its metadata object, by identity). */
const OWN_KEYS = new WeakMap<object, Set<string>>();

/** Records a primitive on the decorated method. A method serves one primitive. */
export function definePrimitive(
  kind: McpPrimitiveDef['kind'],
  options: McpPrimitiveDef['options'],
): MethodDecorator {
  return (_value, ctx) => {
    const what = `${NAMES[kind]} on ${String(ctx.name)}`;

    if (ctx.kind !== 'method') throw new Error(`${what}: only methods are MCP primitives`);

    if (ctx.static || ctx.private) throw new Error(`${what}: use a public instance method`);

    if (typeof ctx.name !== 'string') throw new Error(`${what}: give the method a string name`);

    const list = ownList<McpPrimitiveDef>(ctx.metadata, MCP_PRIMITIVES);
    const own = OWN_KEYS.get(ctx.metadata) ?? new Set<string>();
    const at = list.findIndex((d) => d.key === ctx.name);

    if (at !== -1 && own.has(ctx.name))
      throw new Error(
        `${what}: the method already has ${NAMES[list[at]!.kind]}; a method serves one primitive`,
      );

    const def = { kind, key: ctx.name, options: { ...options } } as McpPrimitiveDef;

    // An override re-decorated in a subclass replaces what it inherited.
    if (at !== -1) list[at] = def;
    else list.push(def);

    own.add(ctx.name);
    OWN_KEYS.set(ctx.metadata, own);
  };
}

/** The primitives `cls`'s methods declare (its own and its parents'). */
export function getPrimitives(cls: Function): readonly McpPrimitiveDef[] {
  return readMeta<McpPrimitiveDef[]>(cls, MCP_PRIMITIVES) ?? [];
}
