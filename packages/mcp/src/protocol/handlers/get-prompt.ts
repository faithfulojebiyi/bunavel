import { McpExecutionContext } from '../../execution/mcp-execution-context';
import type { McpCall } from '../../execution/mcp-call';
import type { JsonObject } from '../../interfaces/protocol.interface';
import type { McpView } from '../../registry/mcp-view';
import { ErrorCode } from '../error-codes';
import { toMcpError } from '../map-error';
import { McpError } from '../mcp-error';
import { isInputRequired, toGetPromptResult } from '../results';
import {
  type DispatchDeps,
  objectParam,
  runEntry,
  stringParam,
  validateInPipeline,
} from './dispatch-deps';

/** `prompts/get`. */
export async function getPrompt(
  deps: DispatchDeps,
  call: McpCall,
  view: McpView,
): Promise<JsonObject> {
  const name = stringParam(call.params, 'name');
  const entry = view.prompt(name);

  if (!entry) throw new McpError(ErrorCode.InvalidParams, `Prompt ${name} not found`);

  const args = objectParam(call.params, 'arguments') ?? {};

  try {
    const ctx = new McpExecutionContext(call, entry.info, args as Record<string, unknown>);

    validateInPipeline(
      ctx,
      entry.args,
      (issues) => `Invalid arguments for prompt ${name}: ${issues}`,
    );
    const value = await runEntry(entry, ctx);

    if (isInputRequired(value)) {
      if (call.serving.era === 'modern') return value as JsonObject;

      throw new McpError(
        ErrorCode.InternalError,
        `Prompt ${name} needs more input, which needs protocol revision 2026-07-28`,
      );
    }

    return toGetPromptResult(value) as unknown as JsonObject;
  } catch (error) {
    throw toMcpError(error, deps.map, deps.report);
  }
}
