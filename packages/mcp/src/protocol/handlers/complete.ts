import { McpExecutionContext } from '../../execution/mcp-execution-context';
import type { McpCall } from '../../execution/mcp-call';
import type { McpCompleter } from '../../interfaces/primitive-options.interface';
import type { JsonObject } from '../../interfaces/protocol.interface';
import type { McpView } from '../../registry/mcp-view';
import { ErrorCode } from '../error-codes';
import { toMcpError } from '../map-error';
import { McpError } from '../mcp-error';
import { isPlainObject } from '../jsonrpc';
import { runInCall } from '@bunavel/core/internal';
import type { DispatchDeps } from './dispatch-deps';

const EMPTY = { completion: { values: [], hasMore: false } };
const MAX_VALUES = 100;

/** `completion/complete`: a prompt argument's or a resource template variable's suggestions. */
export async function complete(
  deps: DispatchDeps,
  call: McpCall,
  view: McpView,
): Promise<JsonObject> {
  const { ref, argument, context } = call.params;

  if (
    !isPlainObject(ref) ||
    !isPlainObject(argument) ||
    typeof argument.name !== 'string' ||
    typeof argument.value !== 'string'
  )
    throw new McpError(
      ErrorCode.InvalidParams,
      'Invalid params: completion/complete needs ref and argument { name, value }',
    );

  let completer: McpCompleter | string | undefined;
  let entry;

  if (ref.type === 'ref/prompt' && typeof ref.name === 'string') {
    entry = view.prompt(ref.name);

    if (!entry) throw new McpError(ErrorCode.InvalidParams, `Prompt ${ref.name} not found`);

    completer = ownCompleter(entry.completers, argument.name);
  } else if (ref.type === 'ref/resource' && typeof ref.uri === 'string') {
    entry = view.template(ref.uri);

    if (!entry) {
      if (view.resource(ref.uri)) return EMPTY;

      throw new McpError(ErrorCode.InvalidParams, `Resource template ${ref.uri} not found`);
    }

    completer = ownCompleter(entry.completers, argument.name);
  } else {
    throw new McpError(
      ErrorCode.InvalidParams,
      `Invalid completion reference: ${JSON.stringify(ref)}`,
    );
  }

  if (!completer) return EMPTY;

  const given = isPlainObject(context) && isPlainObject(context.arguments) ? context.arguments : {};

  // Completers are typed for strings: an object such as `{ $ne: null }` never reaches one.
  if (!Object.values(given).every((v) => typeof v === 'string'))
    throw new McpError(
      ErrorCode.InvalidParams,
      'Invalid params: context.arguments values must be strings',
    );

  const args = given as Record<string, string>;
  const ctx = new McpExecutionContext(call, entry.info, args);
  const named = completer;

  ctx._run = (instance) => {
    const fn =
      typeof named === 'string'
        ? ((instance as Record<string, McpCompleter> | undefined)?.[named]?.bind(instance) ??
          missingMethod(named, entry.where))
        : named;

    return fn(argument.value as string, { arguments: args, ctx });
  };

  try {
    // Behind the primitive's guards: a completer may reveal what a guard would hide.
    const values = await runInCall(ctx, (c) => entry.guarded(c));

    if (!Array.isArray(values) || !values.every((v) => typeof v === 'string'))
      throw new TypeError(`the completer of ${entry.where} must return an array of strings`);

    return {
      completion: {
        values: values.slice(0, MAX_VALUES),
        total: values.length,
        hasMore: values.length > MAX_VALUES,
      },
    };
  } catch (error) {
    throw toMcpError(error, deps.map, deps.report);
  }
}

function missingMethod(name: string, where: string): never {
  throw new TypeError(`${where}: complete names "${name}", which is not a method of the class`);
}

/** The completer declared for `name`: own keys only, so `constructor` names none. */
function ownCompleter(
  completers: Readonly<Record<string, McpCompleter | string>>,
  name: string,
): McpCompleter | string | undefined {
  return Object.hasOwn(completers, name) ? completers[name] : undefined;
}
