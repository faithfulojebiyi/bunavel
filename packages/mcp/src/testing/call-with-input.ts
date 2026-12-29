import type {
  CallToolResult,
  InputRequests,
  InputResponses,
  JsonObject,
} from '../interfaces/protocol.interface';

/**
 * Multi round-trip `tools/call`: `answer` gets each `inputRequests` the tool sends, until a
 * complete result (or `maxRounds`).
 */
export async function callWithInput(
  call: (params: JsonObject) => Promise<JsonObject>,
  name: string,
  args: Record<string, unknown>,
  answer: (requests: InputRequests) => InputResponses | Promise<InputResponses>,
  maxRounds: number,
): Promise<CallToolResult & JsonObject> {
  let extra: JsonObject = {};

  for (let round = 0; round < maxRounds; round++) {
    const result = await call({ name, arguments: args, ...extra });

    if (result.resultType !== 'input_required') return result as CallToolResult & JsonObject;

    extra = {
      ...(result.inputRequests !== undefined && {
        inputResponses: await answer(result.inputRequests as InputRequests),
      }),
      ...(result.requestState !== undefined && { requestState: result.requestState }),
    };
  }

  throw new Error(`${name} still asks for input after ${maxRounds} rounds`);
}
