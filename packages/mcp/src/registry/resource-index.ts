import { decodedKey, normalized } from '../utils/normalize-uri';
import type { McpResourceEntry } from './mcp-entries';

/**
 * Fixed resources by URI: as declared and in canonical form (`https://Example.com/x` is read as
 * `https://example.com/x`), plus fully decoded, so a template can't serve another spelling of one.
 */
export class ResourceIndex {
  private readonly byUri = new Map<string, McpResourceEntry>();
  private readonly byDecoded = new Map<string, McpResourceEntry>();

  get(uri: string): McpResourceEntry | undefined {
    return this.byUri.get(uri) ?? this.byUri.get(normalized(uri));
  }

  /** A fixed resource whose URI, fully decoded, is `uri`'s. */
  shadow(uri: string): McpResourceEntry | undefined {
    return this.byDecoded.get(decodedKey(uri));
  }

  /** Adds `entry`; throws when its URI is taken. */
  add(entry: McpResourceEntry): void {
    const keys = new Set([entry.uri, normalized(entry.uri)]);
    const clash = [...keys].map((k) => this.byUri.get(k)).find(Boolean);

    if (clash)
      throw new Error(
        `MCP resource "${entry.uri}" is declared twice: ${clash.where} and ${entry.where}`,
      );

    for (const key of keys) this.byUri.set(key, entry);

    const decoded = decodedKey(entry.uri);

    if (!this.byDecoded.has(decoded)) this.byDecoded.set(decoded, entry);
  }

  /** Removes `entry`; false when it isn't indexed. */
  remove(entry: McpResourceEntry): boolean {
    if (this.byUri.get(entry.uri) !== entry) return false;

    this.byUri.delete(entry.uri);
    this.byUri.delete(normalized(entry.uri));

    const decoded = decodedKey(entry.uri);

    // Another resource with the same decoded URI (`a%2Fb` and `a/b`) takes over its shadow.
    if (this.byDecoded.get(decoded) === entry) {
      this.byDecoded.delete(decoded);

      for (const other of this.byUri.values())
        if (decodedKey(other.uri) === decoded) {
          this.byDecoded.set(decoded, other);
          break;
        }
    }

    return true;
  }
}
