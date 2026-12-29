import type { JsonObject } from '../interfaces/protocol.interface';

async function* sseMessages(res: Response): AsyncGenerator<JsonObject> {
  if (!res.body) return;

  const decoder = new TextDecoder();
  let buffer = '';

  for await (const chunk of res.body) {
    buffer += decoder.decode(chunk, { stream: true });
    let end = buffer.indexOf('\n\n');

    while (end !== -1) {
      const event = buffer.slice(0, end);

      buffer = buffer.slice(end + 2);

      const data = event
        .split('\n')
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).replace(/^ /, ''))
        .join('\n');

      if (data) yield JSON.parse(data) as JsonObject;

      end = buffer.indexOf('\n\n');
    }
  }
}

/** The JSON-RPC messages of a response: its JSON body (one message or a batch), or its SSE events. */
export async function readMessages(res: Response): Promise<JsonObject[]> {
  const type = res.headers.get('content-type') ?? '';

  if (type.startsWith('text/event-stream')) {
    const out: JsonObject[] = [];

    for await (const message of sseMessages(res)) out.push(message);

    return out;
  }

  const text = await res.text();

  if (!text) return [];

  let body: JsonObject | JsonObject[];

  try {
    body = JSON.parse(text) as JsonObject | JsonObject[];
  } catch {
    throw new Error(`not a JSON-RPC answer (HTTP ${res.status}): ${text.slice(0, 200)}`);
  }

  return Array.isArray(body) ? body : [body];
}

/** The SSE events of a response, as they arrive. */
readMessages.stream = sseMessages;
