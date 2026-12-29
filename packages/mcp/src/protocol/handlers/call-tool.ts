import { McpExecutionContext } from '../../execution/mcp-execution-context';
import type { McpCall } from '../../execution/mcp-call';
import type { CallToolResult, JsonObject } from '../../interfaces/protocol.interface';
import type { McpView } from '../../registry/mcp-view';
import { runSchema } from '../../utils/prepare-schema';
import { ErrorCode } from '../error-codes';
import { toolErrorText } from '../map-error';
import { isServerClosing, McpError } from '../mcp-error';
import {
  isInputRequired,
  toCallToolResult,
  toLegacyToolResult,
  toolError,
  withParsedOutput,
  withTextFallback,
} from '../results';
import {
  type DispatchDeps,
  objectParam,
  runEntry,
  stringParam,
  validateInPipeline,
} from './dispatch-deps';

/**
 * `tools/call`: an unknown tool is a protocol error; everything that goes wrong once the tool
 * is found (invalid arguments, the method throwing, an invalid result) is a result with
 * `isError: true`, which the model reads and can act on.
 */
export async function callTool(
  deps: DispatchDeps,
  call: McpCall,
  view: McpView,
): Promise<JsonObject> {
  const name = stringParam(call.params, 'name');
  const entry = view.tool(name);

  if (!entry) throw new McpError(ErrorCode.InvalidParams, `Tool ${name} not found`);

  const modern = call.serving.era === 'modern';

  try {
    const args = objectParam(call.params, 'arguments') ?? {};
    const ctx = new McpExecutionContext(call, entry.info, args as Record<string, unknown>);

    validateInPipeline(
      ctx,
      entry.input,
      (issues) => `Input validation error: Invalid arguments for tool ${name}: ${issues}`,
    );
    const value = await runEntry(entry, ctx);

    if (isInputRequired(value)) {
      if (modern) return value as JsonObject;

      throw new McpError(
        ErrorCode.InternalError,
        `Tool ${name} needs more input, which needs protocol revision 2026-07-28`,
      );
    }

    let result = toCallToolResult(value, entry.output !== undefined);

    if (entry.output && !result.isError) {
      if (result.structuredContent === undefined)
        throw new McpError(
          ErrorCode.InvalidParams,
          `Output validation error: Tool ${name} has an output schema but no structured content was provided`,
        );

      const checked = await runSchema(entry.output, result.structuredContent);

      if (!checked.ok)
        throw new McpError(
          ErrorCode.InvalidParams,
          `Output validation error: Invalid structured content for tool ${name}: ${checked.message}`,
        );

      // What the schema parsed is what is sent: undeclared fields don't reach the client.
      result = withParsedOutput(result, checked.value);
    }

    return project(result, modern, entry.wrapsLegacyOutput);
  } catch (error) {
    // The server's close: the same JSON-RPC error whether it came before or during the pipeline.
    if (isServerClosing(error)) throw error;

    if (
      modern &&
      error instanceof McpError &&
      error.code === ErrorCode.MissingRequiredClientCapability
    )
      throw error;

    return project(toolError(toolErrorText(error, deps.map, deps.report)), modern, false);
  }
}

function project(result: CallToolResult, modern: boolean, wraps: boolean): JsonObject {
  return (modern
    ? withTextFallback(result)
    : toLegacyToolResult(result, wraps)) as unknown as JsonObject;
}
