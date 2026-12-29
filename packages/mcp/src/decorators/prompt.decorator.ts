import type { PromptOptions } from '../interfaces/primitive-options.interface';
import { definePrimitive } from './define-primitive';

/**
 * Exposes the method as an MCP prompt, called as `(args, ctx)` with `args` validated against
 * `argsSchema`. It may return a string (one user message), an array of prompt messages, a
 * GetPromptResult, or `ctx.inputRequired(...)`.
 *
 *   @Prompt({ description: 'Review code', argsSchema: z.object({ code: z.string() }) })
 *   review({ code }: { code: string }) { return `Review this code:\n\n${code}`; }
 */
export function Prompt(options: PromptOptions = {}) {
  return definePrimitive('prompt', options);
}
