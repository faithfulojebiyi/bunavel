import type {
  CallToolResult,
  ContentBlock,
  GetPromptResult,
  PromptMessage,
  ReadResourceResult,
  ResourceContents,
} from '../interfaces/protocol.interface';
import { isPlainObject } from './jsonrpc';

/**
 * Marks the interim results `ctx.inputRequired()` built: only these go out as input requests.
 * An enumerable symbol key survives an interceptor's `{ ...result }`, never reaches JSON, and
 * can't be forged by data a client sent.
 */
const INPUT_REQUIRED = Symbol('bunavel:mcp.inputRequired');

/** Marks a result `ctx.inputRequired()` built (capabilities checked, state signed). */
export function markInputRequired<T extends object>(result: T): T {
  Object.defineProperty(result, INPUT_REQUIRED, { value: true, enumerable: true });

  return result;
}

/**
 * Whether a method returned `ctx.inputRequired()`'s result. Data that merely looks like one
 * (`{ resultType: 'input_required', ... }`) is the method's data, not an input request.
 */
export function isInputRequired(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as Record<symbol, unknown>)[INPUT_REQUIRED] === true
  );
}

const json = (value: unknown) => JSON.stringify(value) ?? 'null';

const TOOL_KEYS = new Set(['content', 'structuredContent', 'isError', '_meta']);
const READ_KEYS = new Set(['contents', '_meta']);
const PROMPT_KEYS = new Set(['messages', 'description', '_meta']);

/** Whether `value` has only `keys` and, under `list`, an array of `item`s: a result, not data. */
function isResult(
  value: unknown,
  keys: ReadonlySet<string>,
  list: string,
  item: (v: unknown) => boolean,
): value is Record<string, unknown> {
  if (!isPlainObject(value) || !Object.keys(value).every((k) => keys.has(k))) return false;

  const items = value[list];

  return Array.isArray(items) && items.every(item);
}

/** A content block: an object with a string `type`. */
const isContentBlock = (v: unknown) => isPlainObject(v) && typeof v.type === 'string';

function isCallToolResult(value: unknown): value is CallToolResult {
  if (isResult(value, TOOL_KEYS, 'content', isContentBlock)) return true;

  return (
    isPlainObject(value) &&
    'structuredContent' in value &&
    value.content === undefined &&
    Object.keys(value).every((k) => TOOL_KEYS.has(k))
  );
}

/**
 * What a tool method returned, as a CallToolResult: a string is a text block; a
 * CallToolResult is kept; any other value is JSON text. With an output schema (`structured`)
 * the value is also `structuredContent`, strings included.
 */
export function toCallToolResult(value: unknown, structured: boolean): CallToolResult {
  // With an output schema, a result-shaped value without structured content (`{ content: [] }`)
  // is the tool's data: a real result would need structured content anyway.
  const isResultValue =
    isCallToolResult(value) &&
    !(structured && value.structuredContent === undefined && value.isError !== true);

  if (isResultValue) {
    const result = { ...value };

    // With structured content and no content blocks, mirror it as JSON text for older clients.
    if (result.content === undefined && result.structuredContent !== undefined)
      result.content = [{ type: 'text', text: json(result.structuredContent) }];

    // `content` is required: `{ structuredContent: undefined }` still has an (empty) list.
    result.content ??= [];

    return result;
  }

  if (typeof value === 'string')
    return structured
      ? { content: [{ type: 'text', text: value }], structuredContent: value }
      : { content: [{ type: 'text', text: value }] };

  if (value === undefined) return { content: [] };

  if (structured)
    return { content: [{ type: 'text', text: json(value) }], structuredContent: value };

  return { content: [{ type: 'text', text: json(value) }] };
}

/**
 * `result` with its structured content replaced by what the output schema parsed (fields it
 * doesn't declare stripped), and the text blocks that mirrored the old content rebuilt.
 */
export function withParsedOutput(result: CallToolResult, parsed: unknown): CallToolResult {
  const old = result.structuredContent;
  const oldJson = json(old);
  const mirrors = (text: string) => text === oldJson || (typeof old === 'string' && text === old);
  const content = result.content?.map((block) =>
    block.type === 'text' && mirrors(block.text)
      ? { ...block, text: typeof parsed === 'string' ? parsed : json(parsed) }
      : block,
  );

  return { ...result, structuredContent: parsed, ...(content && { content }) };
}

/** A tool's error result: the model reads `text` and can correct its call. */
export function toolError(text: string): CallToolResult {
  return { content: [{ type: 'text', text }], isError: true };
}

/** A non-object `structuredContent` gets a JSON text block when the result has none. */
export function withTextFallback(result: CallToolResult): CallToolResult {
  const sc = result.structuredContent;

  if (sc === undefined || (typeof sc === 'object' && sc !== null && !Array.isArray(sc)))
    return result;

  if (result.content?.some((c) => c.type === 'text')) return result;

  return { ...result, content: [...(result.content ?? []), { type: 'text', text: json(sc) }] };
}

/** 2025-era structured content is an object: a non-object value (or a wrapped schema's) becomes `{ result }`. */
export function toLegacyToolResult(result: CallToolResult, wrapsOutput: boolean): CallToolResult {
  const withText = withTextFallback(result);
  const sc = withText.structuredContent;

  if (sc === undefined) return withText;

  const nonObject = typeof sc !== 'object' || sc === null || Array.isArray(sc);

  return nonObject || wrapsOutput ? { ...withText, structuredContent: { result: sc } } : withText;
}

function isBytes(value: unknown): value is Uint8Array | ArrayBuffer {
  return value instanceof Uint8Array || value instanceof ArrayBuffer;
}

/** A contents item whose `blob` was given as bytes or a Blob, with them as base64 (the wire form). */
async function base64Blob(item: ResourceContents): Promise<ResourceContents> {
  const blob = (item as { blob?: unknown }).blob;

  if (!isBytes(blob) && !(blob instanceof Blob)) return item;

  const bytes =
    blob instanceof Blob
      ? new Uint8Array(await blob.arrayBuffer())
      : blob instanceof Uint8Array
        ? blob
        : new Uint8Array(blob);

  const type = blob instanceof Blob && blob.type && !item.mimeType ? { mimeType: blob.type } : {};

  return { ...item, ...type, blob: bytes.toBase64() } as ResourceContents;
}

function isResourceContents(value: unknown): value is ResourceContents {
  return (
    isPlainObject(value) && typeof value.uri === 'string' && ('text' in value || 'blob' in value)
  );
}

/**
 * What a resource method returned, as a ReadResourceResult for `uri`: a string is text of
 * `mimeType`, bytes (or a Blob) are a base64 blob, contents are kept, anything else is JSON.
 */
export async function toReadResourceResult(
  value: unknown,
  uri: string,
  mimeType: string | undefined,
): Promise<ReadResourceResult> {
  if (isResult(value, READ_KEYS, 'contents', isResourceContents)) {
    const result = value as unknown as ReadResourceResult;

    return { ...result, contents: await Promise.all(result.contents.map(base64Blob)) };
  }

  if (isResourceContents(value)) return { contents: [await base64Blob(value)] };

  if (Array.isArray(value) && value.length > 0 && value.every(isResourceContents))
    return { contents: await Promise.all(value.map(base64Blob)) };

  const type = (fallback: string) => ({ mimeType: mimeType ?? fallback });

  if (typeof value === 'string') return { contents: [{ uri, ...type('text/plain'), text: value }] };

  if (value instanceof Blob) {
    const bytes = new Uint8Array(await value.arrayBuffer());

    return {
      contents: [
        {
          uri,
          mimeType: mimeType ?? (value.type || 'application/octet-stream'),
          blob: bytes.toBase64(),
        },
      ],
    };
  }

  if (isBytes(value)) {
    const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);

    return { contents: [{ uri, ...type('application/octet-stream'), blob: bytes.toBase64() }] };
  }

  return { contents: [{ uri, ...type('application/json'), text: json(value) }] };
}

function isPromptMessage(value: unknown): value is PromptMessage {
  return (
    isPlainObject(value) &&
    (value.role === 'user' || value.role === 'assistant') &&
    isPlainObject(value.content) &&
    typeof value.content.type === 'string'
  );
}

/**
 * What a prompt method returned, as a GetPromptResult: a string is one user message, prompt
 * messages are kept, a GetPromptResult is kept.
 */
export function toGetPromptResult(value: unknown): GetPromptResult {
  const base = {};

  if (typeof value === 'string')
    return { ...base, messages: [{ role: 'user', content: { type: 'text', text: value } }] };

  if (isResult(value, PROMPT_KEYS, 'messages', isPromptMessage))
    return { ...base, ...(value as unknown as GetPromptResult) };

  if (isPromptMessage(value)) return { ...base, messages: [value] };

  if (Array.isArray(value) && value.every(isPromptMessage)) return { ...base, messages: value };

  throw new TypeError(
    'a prompt returns a string, a prompt message ({ role, content }), an array of them, or { messages }',
  );
}

export type { ContentBlock };
