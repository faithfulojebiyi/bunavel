import type { JsonRpcRequest } from '../interfaces/protocol.interface';
import { isPlainObject } from '../protocol/jsonrpc';
import { findResource } from '../protocol/handlers/read-resource';
import type { McpView } from '../registry/mcp-view';

/** The OAuth scopes the primitive a request targets declares (`scopes`), if any. */
export function scopesFor(view: McpView, request: JsonRpcRequest): string[] | undefined {
  const params = request.params ?? {};
  const name = typeof params.name === 'string' ? params.name : undefined;
  const uri = typeof params.uri === 'string' ? params.uri : undefined;

  switch (request.method) {
    case 'tools/call':
      return name === undefined ? undefined : view.tool(name)?.options.scopes;
    case 'prompts/get':
      return name === undefined ? undefined : view.prompt(name)?.options.scopes;
    case 'resources/read':
      return uri !== undefined && URL.canParse(uri)
        ? findResource(view, uri)?.entry.options.scopes
        : undefined;

    case 'completion/complete': {
      const ref = params.ref;

      if (!isPlainObject(ref)) return undefined;

      if (ref.type === 'ref/prompt' && typeof ref.name === 'string')
        return view.prompt(ref.name)?.options.scopes;

      if (ref.type === 'ref/resource' && typeof ref.uri === 'string')
        return view.template(ref.uri)?.options.scopes;

      return undefined;
    }

    default:
      return undefined;
  }
}
