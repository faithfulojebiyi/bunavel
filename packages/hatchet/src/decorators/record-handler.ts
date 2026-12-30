import { ownList } from '@bunavel/core/internal';
import { TASKS } from '../hatchet.constants';
import type { HandlerRole, TaskDef } from '../interfaces/task-def.interface';

/** Record a decorated method in its class's metadata. */
export function recordHandler(
  decorator: string,
  role: HandlerRole,
  ctx: ClassMethodDecoratorContext<any, any>,
): void {
  if (ctx.static || ctx.private)
    throw new TypeError(
      `${decorator}('${role.contract.name}') must decorate a public instance method, not ${String(ctx.name)}`,
    );

  const defs = ownList<TaskDef>(ctx.metadata, TASKS);

  // Re-decorating an overridden method replaces what it inherited for that method;
  // decorators stacked on the same class's method all stay.
  for (let i = defs.length - 1; i >= 0; i--) {
    const d = defs[i]!;

    if (d.key === ctx.name && d.owner !== ctx.metadata) defs.splice(i, 1);
  }

  defs.push({ key: ctx.name, role, owner: ctx.metadata });
}
