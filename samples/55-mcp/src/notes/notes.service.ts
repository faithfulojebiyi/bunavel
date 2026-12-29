import { Injectable, inject } from 'bunavel';
import { McpNotifier } from 'bunavel/mcp';

export interface Note {
  id: string;
  text: string;
  tags: string[];
}

/** An in-memory note store. Changes notify subscribed MCP clients. */
@Injectable()
export class NotesService {
  private readonly notifier = inject(McpNotifier);
  private readonly notes = new Map<string, Note>();
  private next = 1;

  add(text: string, tags: string[] = []): Note {
    const note = { id: String(this.next++), text, tags };

    this.notes.set(note.id, note);
    this.notifier.resourceUpdated('notes://recent');

    return note;
  }

  find(id: string): Note | undefined {
    return this.notes.get(id);
  }

  search(query: string): Note[] {
    const q = query.toLowerCase();

    return [...this.notes.values()].filter(
      (n) => n.text.toLowerCase().includes(q) || n.tags.some((t) => t.toLowerCase() === q),
    );
  }

  recent(count: number): Note[] {
    return [...this.notes.values()].slice(-count).reverse();
  }

  remove(id: string): boolean {
    const removed = this.notes.delete(id);

    if (removed) {
      this.notifier.resourceUpdated(`notes://${id}`);
      this.notifier.resourceUpdated('notes://recent');
    }

    return removed;
  }

  ids(prefix: string): string[] {
    return [...this.notes.keys()].filter((id) => id.startsWith(prefix));
  }
}
