import { decodedKey } from './utils/normalize-uri';

/** A change `subscriptions/listen` streams (and 2025-era stdio connections) are told about. */
export type McpChange =
  | { type: 'tools' }
  | { type: 'prompts' }
  | { type: 'resources' }
  /** `key` is the URI fully decoded, as subscriptions are matched on it (another spelling hears it). */
  | { type: 'resource'; uri: string; key: string };

type Listener = (change: McpChange) => void;

/**
 * Tells subscribed clients what changed: `notifications/tools/list_changed` and the like on
 * their `subscriptions/listen` streams. McpRegistry calls the list ones itself when it
 * registers or removes a primitive; call them yourself when what `filter` keeps changes (a
 * feature flag flips), and `resourceUpdated()` when a resource's content does.
 *
 *   inject(McpNotifier).resourceUpdated('notes://all');
 *
 * In-process: each instance notifies its own streams. Behind a load balancer, call it on
 * every instance (from a pub/sub message, an event).
 */
export class McpNotifier {
  private readonly listeners = new Set<Listener>();

  toolsChanged(): void {
    this.emit({ type: 'tools' });
  }

  promptsChanged(): void {
    this.emit({ type: 'prompts' });
  }

  resourcesChanged(): void {
    this.emit({ type: 'resources' });
  }

  /** The content of the resource at `uri` changed. */
  resourceUpdated(uri: string): void {
    this.emit({ type: 'resource', uri, key: decodedKey(uri) });
  }

  /** @internal */
  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);

    return () => this.listeners.delete(listener);
  }

  private emit(change: McpChange): void {
    for (const listener of this.listeners) {
      try {
        listener(change);
      } catch (error) {
        console.error('[bunavel] MCP change listener failed:', error);
      }
    }
  }
}
