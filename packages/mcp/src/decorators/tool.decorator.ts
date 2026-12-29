import type { ToolOptions } from '../interfaces/primitive-options.interface';
import { definePrimitive } from './define-primitive';

/**
 * Exposes the method as an MCP tool, called as `(input, ctx)`: the arguments validated
 * against `inputSchema`, and the McpExecutionContext. Guards, interceptors and filters run
 * around it, as on routes.
 *
 * It may return a string (a text block), a CallToolResult, `ctx.inputRequired(...)`, or any
 * value: JSON text, and `structuredContent` too with an `outputSchema`. Errors become a
 * result with `isError: true` and the error's message (an HttpException's, an McpError's;
 * `Internal server error` for others, which are logged).
 *
 *   @Tool({ description: 'Save a note', inputSchema: z.object({ text: z.string() }) })
 *   add({ text }: { text: string }, ctx: McpExecutionContext) {
 *     return this.notes.add(text, ctx.user?.id);
 *   }
 */
export function Tool(options: ToolOptions = {}) {
  return definePrimitive('tool', options);
}
