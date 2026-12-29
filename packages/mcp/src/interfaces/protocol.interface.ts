/**
 * The MCP wire shapes bunavel/mcp reads and writes (revision 2026-07-28, and what the 2025
 * revisions share with it). Only what servers build or receive; see the specification's
 * schema for the full protocol.
 */

export type JsonObject = { [key: string]: unknown };
export type RequestId = string | number;
export type Role = 'user' | 'assistant';
export type LoggingLevel =
  'debug' | 'info' | 'notice' | 'warning' | 'error' | 'critical' | 'alert' | 'emergency';

export interface Icon {
  /** An `https:` or `data:` URI. */
  src: string;
  mimeType?: string;
  /** e.g. `['48x48']`, `['any']` for SVG. */
  sizes?: string[];
  theme?: 'light' | 'dark';
}

/** A client's or server's identity (`clientInfo`, `serverInfo`). */
export interface Implementation {
  name: string;
  version: string;
  title?: string;
  description?: string;
  websiteUrl?: string;
  icons?: Icon[];
}

export interface ClientCapabilities {
  experimental?: Record<string, JsonObject>;
  roots?: JsonObject;
  sampling?: { context?: JsonObject; tools?: JsonObject };
  elicitation?: { form?: JsonObject; url?: JsonObject };
  extensions?: Record<string, JsonObject>;
}

export interface ServerCapabilities {
  experimental?: Record<string, JsonObject>;
  logging?: JsonObject;
  completions?: JsonObject;
  prompts?: { listChanged?: boolean };
  resources?: { subscribe?: boolean; listChanged?: boolean };
  tools?: { listChanged?: boolean };
  extensions?: Record<string, JsonObject>;
}

export interface Annotations {
  audience?: Role[];
  /** 0 (least important) to 1 (most). */
  priority?: number;
  /** ISO 8601. */
  lastModified?: string;
}

export interface ToolAnnotations {
  title?: string;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

export interface TextContent {
  type: 'text';
  text: string;
  annotations?: Annotations;
  _meta?: JsonObject;
}

export interface ImageContent {
  type: 'image';
  /** Base64. */
  data: string;
  mimeType: string;
  annotations?: Annotations;
  _meta?: JsonObject;
}

export interface AudioContent {
  type: 'audio';
  /** Base64. */
  data: string;
  mimeType: string;
  annotations?: Annotations;
  _meta?: JsonObject;
}

export interface ResourceLink {
  type: 'resource_link';
  uri: string;
  name: string;
  title?: string;
  description?: string;
  mimeType?: string;
  size?: number;
  icons?: Icon[];
  annotations?: Annotations;
  _meta?: JsonObject;
}

export interface TextResourceContents {
  uri: string;
  mimeType?: string;
  text: string;
  _meta?: JsonObject;
}

export interface BlobResourceContents {
  uri: string;
  mimeType?: string;
  /** Base64. */
  blob: string;
  _meta?: JsonObject;
}

export type ResourceContents = TextResourceContents | BlobResourceContents;

export interface EmbeddedResource {
  type: 'resource';
  resource: ResourceContents;
  annotations?: Annotations;
  _meta?: JsonObject;
}

export type ContentBlock =
  TextContent | ImageContent | AudioContent | ResourceLink | EmbeddedResource;

export interface CallToolResult {
  content: ContentBlock[];
  /** Any JSON value (2026-07-28); an object on the 2025 revisions. */
  structuredContent?: unknown;
  isError?: boolean;
  _meta?: JsonObject;
}

export interface ReadResourceResult {
  contents: ResourceContents[];
  /** Freshness hint in milliseconds (2026-07-28). */
  ttlMs?: number;
  cacheScope?: CacheScope;
  _meta?: JsonObject;
}

export interface PromptMessage {
  role: Role;
  content: ContentBlock;
}

export interface GetPromptResult {
  description?: string;
  messages: PromptMessage[];
  _meta?: JsonObject;
}

export type CacheScope = 'public' | 'private';

/** Caching hints for cacheable results (2026-07-28): `ttlMs` and `cacheScope`. */
export interface CacheHint {
  /** How long a client may consider the result fresh. Default 0. */
  ttlMs?: number;
  /** `'public'`: shared caches may store it; `'private'` (default): one authorization context. */
  cacheScope?: CacheScope;
}

/* Multi round-trip requests (2026-07-28) */

export interface SamplingMessage {
  role: Role;
  content: JsonObject | JsonObject[];
  _meta?: JsonObject;
}

export interface CreateMessageRequest {
  method: 'sampling/createMessage';
  params: {
    messages: SamplingMessage[];
    maxTokens: number;
    systemPrompt?: string;
    temperature?: number;
    stopSequences?: string[];
    modelPreferences?: JsonObject;
    includeContext?: 'none';
    metadata?: JsonObject;
    tools?: JsonObject[];
    toolChoice?: { mode?: 'auto' | 'required' | 'none' };
  };
}

export interface CreateMessageResult {
  role: Role;
  content: JsonObject | JsonObject[];
  model: string;
  stopReason?: string;
}

export interface ListRootsRequest {
  method: 'roots/list';
  params?: { _meta?: JsonObject };
}

export interface ListRootsResult {
  roots: Array<{ uri: string; name?: string; _meta?: JsonObject }>;
}

export type ElicitationPrimitive =
  | {
      type: 'string';
      title?: string;
      description?: string;
      minLength?: number;
      maxLength?: number;
      format?: 'email' | 'uri' | 'date' | 'date-time';
      default?: string;
      enum?: string[];
      enumNames?: string[];
      oneOf?: Array<{ const: string; title: string }>;
    }
  | {
      type: 'number' | 'integer';
      title?: string;
      description?: string;
      minimum?: number;
      maximum?: number;
      default?: number;
    }
  | { type: 'boolean'; title?: string; description?: string; default?: boolean }
  | {
      type: 'array';
      title?: string;
      description?: string;
      minItems?: number;
      maxItems?: number;
      items: JsonObject;
      default?: string[];
    };

export interface ElicitRequest {
  method: 'elicitation/create';
  params:
    | {
        mode?: 'form';
        message: string;
        requestedSchema: {
          $schema?: string;
          type: 'object';
          properties: Record<string, ElicitationPrimitive>;
          required?: string[];
        };
      }
    | { mode: 'url'; message: string; url: string };
}

export interface ElicitResult {
  action: 'accept' | 'decline' | 'cancel';
  content?: Record<string, string | number | boolean | string[]>;
}

export type InputRequest = CreateMessageRequest | ListRootsRequest | ElicitRequest;
export type InputResponse = CreateMessageResult | ListRootsResult | ElicitResult;
export type InputRequests = Record<string, InputRequest>;
export type InputResponses = Record<string, InputResponse>;

/** An interim result: the client gathers `inputRequests` and retries with `inputResponses`. */
export interface InputRequiredResult {
  resultType: 'input_required';
  inputRequests?: InputRequests;
  /** Opaque to the client, echoed back on the retry. */
  requestState?: string;
}

export interface JsonRpcRequest {
  jsonrpc: '2.0';
  id: RequestId;
  method: string;
  params?: JsonObject;
}

export interface JsonRpcNotification {
  jsonrpc: '2.0';
  method: string;
  params?: JsonObject;
}

export interface JsonRpcError {
  code: number;
  message: string;
  data?: unknown;
}

export type JsonRpcResponse =
  | { jsonrpc: '2.0'; id: RequestId; result: JsonObject }
  | { jsonrpc: '2.0'; id?: RequestId | null; error: JsonRpcError };

export type JsonRpcMessage = JsonRpcRequest | JsonRpcNotification | JsonRpcResponse;
