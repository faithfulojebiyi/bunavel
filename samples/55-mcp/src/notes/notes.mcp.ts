import { Injectable, NotFoundException, inject } from 'bunavel';
import {
  type ElicitResult,
  type McpExecutionContext,
  McpInput,
  Prompt,
  Resource,
  ResourceTemplate,
  Tool,
} from 'bunavel/mcp';
import { z } from 'zod';
import { NotesService } from './notes.service';

const NoteSchema = z.object({ id: z.string(), text: z.string(), tags: z.array(z.string()) });

/** The notes app's MCP primitives: tools, resources and a prompt. */
@Injectable()
export class NotesMcp {
  private readonly notes = inject(NotesService);

  @Tool({
    description: 'Save a note',
    inputSchema: z.object({
      text: z.string().min(1).describe('The note'),
      tags: z.array(z.string()).optional().describe('Tags to file it under'),
    }),
    outputSchema: NoteSchema,
  })
  add({ text, tags }: { text: string; tags?: string[] }) {
    return this.notes.add(text, tags);
  }

  @Tool({
    description: 'Search notes by text or tag',
    inputSchema: z.object({ query: z.string() }),
    outputSchema: z.array(NoteSchema),
    annotations: { readOnlyHint: true },
  })
  search({ query }: { query: string }) {
    return this.notes.search(query);
  }

  @Tool({
    description: 'Delete a note, after the user confirms',
    inputSchema: z.object({ id: z.string() }),
    annotations: { destructiveHint: true },
  })
  remove({ id }: { id: string }, ctx: McpExecutionContext) {
    const note = this.notes.find(id);

    if (!note) throw new NotFoundException(`No note ${id}`);

    const answer = ctx.inputResponse<ElicitResult>('confirm');

    // On 2026-07-28 ask the user first, with a form; clients that can't show one delete directly.
    if (!answer && ctx.era === 'modern' && ctx.hasClientCapability('elicitation.form'))
      return ctx.inputRequired({
        inputRequests: {
          confirm: McpInput.elicit(`Delete "${note.text}"?`, z.object({ sure: z.boolean() })),
        },
      });

    if (answer && (answer.action !== 'accept' || answer.content?.sure !== true)) return 'Kept.';

    this.notes.remove(id);

    return `Deleted note ${id}.`;
  }

  @Resource({
    uri: 'notes://recent',
    mimeType: 'application/json',
    description: 'The ten latest notes',
  })
  recent() {
    return this.notes.recent(10);
  }

  @ResourceTemplate({
    uriTemplate: 'notes://{id}',
    mimeType: 'text/plain',
    complete: { id: 'completeId' },
  })
  note({ id }: { id: string }) {
    const note = this.notes.find(id);

    if (!note) throw new NotFoundException();

    return note.text;
  }

  /** Suggests note ids as the user types one. */
  completeId(value: string) {
    return this.notes.ids(value);
  }

  @Prompt({
    description: 'Summarize the notes on a topic',
    argsSchema: z.object({ topic: z.string().describe('A word or tag') }),
  })
  summarize({ topic }: { topic: string }) {
    const found = this.notes.search(topic).map((n) => `- ${n.text}`);

    return `Summarize my notes about ${topic} in three bullet points:\n${found.join('\n') || '(none yet)'}`;
  }
}
