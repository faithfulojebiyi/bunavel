// Primitives the MCP tests serve, and an SDK McpServer serving the same ones.
import { Injectable, NotFoundException } from 'bunavel';
import { type McpExecutionContext, Prompt, Resource, ResourceTemplate, Tool } from 'bunavel/mcp';
import { McpServer, ResourceTemplate as SdkTemplate } from '@modelcontextprotocol/server';
import { z } from 'zod';

export const addInput = z.object({ a: z.number(), b: z.number() });
export const addOutput = z.object({ sum: z.number() });
export const echoInput = z.object({ text: z.string() });
export const reviewArgs = z.object({ code: z.string().describe('The code') });
const NOTES = new Map([['1', 'first note']]);

@Injectable()
export class Notes {
  @Tool({ description: 'Add two numbers', inputSchema: addInput, outputSchema: addOutput })
  add({ a, b }: { a: number; b: number }) {
    return { sum: a + b };
  }

  @Tool({ description: 'Echo', inputSchema: echoInput })
  echo({ text }: { text: string }, ctx: McpExecutionContext) {
    ctx.reportProgress(1, 2, 'halfway');

    return text;
  }

  @Tool({ description: 'A list', outputSchema: z.array(z.number()) })
  list() {
    return [1, 2, 3];
  }

  @Resource({ uri: 'config://app', mimeType: 'application/json' })
  config() {
    return { theme: 'dark' };
  }

  @ResourceTemplate({
    uriTemplate: 'notes://{id}',
    mimeType: 'text/plain',
    complete: { id: (v) => ['1', '2', '10'].filter((x) => x.startsWith(v)) },
  })
  note({ id }: { id: string }) {
    const note = NOTES.get(id);

    if (!note) throw new NotFoundException();

    return note;
  }

  @Prompt({ description: 'Review code', argsSchema: reviewArgs })
  review({ code }: { code: string }) {
    return `Review:\n${code}`;
  }
}

/** The official SDK's server, with the same primitives (for differential tests). */
export function sdkNotes(): McpServer {
  const server = new McpServer(
    { name: 'notes', version: '1.0.0' },
    { instructions: 'Use the notes.' },
  );

  server.registerTool(
    'add',
    { description: 'Add two numbers', inputSchema: addInput, outputSchema: addOutput },
    ({ a, b }) => ({
      content: [{ type: 'text', text: JSON.stringify({ sum: a + b }) }],
      structuredContent: { sum: a + b },
    }),
  );
  server.registerTool('echo', { description: 'Echo', inputSchema: echoInput }, ({ text }) => ({
    content: [{ type: 'text', text }],
  }));
  server.registerTool('list', { description: 'A list', outputSchema: z.array(z.number()) }, () => ({
    content: [],
    structuredContent: [1, 2, 3],
  }));
  server.registerResource('config', 'config://app', { mimeType: 'application/json' }, (uri) => ({
    contents: [{ uri: uri.href, mimeType: 'application/json', text: '{"theme":"dark"}' }],
  }));
  server.registerResource(
    'note',
    new SdkTemplate('notes://{id}', {
      list: undefined,
      complete: { id: (v: string) => ['1', '2', '10'].filter((x) => x.startsWith(v)) },
    }),
    { mimeType: 'text/plain' },
    (uri, { id }) => {
      const note = NOTES.get(String(id));

      if (!note)
        throw Object.assign(new Error('Resource not found'), {
          code: -32602,
          data: { uri: uri.href },
        });

      return { contents: [{ uri: uri.href, mimeType: 'text/plain', text: note }] };
    },
  );
  server.registerPrompt(
    'review',
    { description: 'Review code', argsSchema: reviewArgs },
    ({ code }) => ({
      messages: [{ role: 'user', content: { type: 'text', text: `Review:\n${code}` } }],
    }),
  );

  return server;
}
