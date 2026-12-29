import type { ModuleRef } from '@bunavel/core';
import { getPrimitives } from '../decorators/define-primitive';

type Records = ModuleRef['records'];
type ProviderRecord = Records extends Map<unknown, infer R> ? R : never;

/**
 * The class whose decorators declare a provider's primitives: the token when it is a
 * decorated class (so `overrideProvider(Tools).useValue(...)` keeps serving Tools' primitives),
 * else the class the record builds (`{ provide: 'TOOLS', useClass: Tools }`). Aliases
 * (`useExisting`) are skipped: their target serves the primitives once.
 */
export function primitiveClassOf(token: unknown, record: ProviderRecord): Function | undefined {
  const p = record.provider;

  if (typeof p === 'object' && 'useExisting' in p) return undefined;

  if (typeof token === 'function' && getPrimitives(token).length > 0) return token;

  if (typeof p === 'function') return p;

  if ('useClass' in p) return p.useClass;

  if (record.state !== 'done') return undefined;

  const instance = record.instance;

  if (typeof instance !== 'object' || instance === null) return undefined;

  const ctor: unknown = Object.getPrototypeOf(instance)?.constructor;

  return typeof ctor === 'function' && ctor !== Object ? ctor : undefined;
}
