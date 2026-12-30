import type { McpHttpOptions } from '../interfaces/mcp-module-options.interface';

const LOCAL = ['localhost', '127.0.0.1', '[::1]'];

function hostnameOf(value: string): string | undefined {
  // A bare IPv6 address (`::1`) is bracketed, as URLs write it.
  if (/^[0-9a-f:]+$/i.test(value) && value.split(':').length > 2) value = `[${value}]`;

  try {
    const name = new URL(value.includes('://') ? value : `http://${value}`).hostname;

    // A fully qualified name's trailing dot (`localhost.`) names the same host.
    return name.toLowerCase().replace(/\.$/, '');
  } catch {
    return undefined;
  }
}

/** A Host header's hostname: `host[:port]` only, so `evil.com@localhost` names no host. */
function hostHeaderName(value: string): string | undefined {
  if (!/^(\[[0-9a-f:.]+\]|[^\s:@/\\?#[\]]+)(:\d+)?$/i.test(value)) return undefined;

  return hostnameOf(value);
}

/** An Origin header's hostname: `scheme://host[:port]` only, nothing a URL may add to it. */
function originName(value: string): string | undefined {
  try {
    const url = new URL(value);

    const extra = url.username || url.password || url.search || url.hash;

    if (extra || (url.pathname !== '' && url.pathname !== '/') || value.includes('@'))
      return undefined;

    return url.hostname.toLowerCase().replace(/\.$/, '');
  } catch {
    return undefined;
  }
}

/**
 * Throws at boot for an `allowedHosts` or `allowedOrigins` entry with a wildcard: entries are
 * exact hostnames, so one would match nothing.
 */
export function checkAllowLists(options: McpHttpOptions | undefined): void {
  const lists = { allowedHosts: options?.allowedHosts, allowedOrigins: options?.allowedOrigins };

  for (const [name, list] of Object.entries(lists)) {
    if (list === undefined || (list === false && name === 'allowedOrigins')) continue;

    if (!Array.isArray(list) || list.some((entry) => typeof entry !== 'string'))
      throw new TypeError(
        `McpModule: http.${name} must be an array of hostnames` +
          (name === 'allowedOrigins' ? ' (or false)' : ''),
      );

    for (const entry of list)
      if (entry.includes('*'))
        throw new TypeError(
          `McpModule: http.${name} lists exact hostnames, so '${entry}' would match nothing. ` +
            (name === 'allowedOrigins'
              ? 'List each hostname, or pass false to turn the Origin check off.'
              : 'List each hostname.'),
        );
  }
}

/**
 * The 403 for a request from a disallowed Host or browser Origin (DNS rebinding, cross-site
 * requests to a local server), or undefined to serve it.
 */
export function checkOrigin(req: Request, options: McpHttpOptions | undefined): string | undefined {
  const hosts = options?.allowedHosts;

  if (hosts) {
    // A request built in-process may have no Host header: its URL's host stands in.
    const host = hostHeaderName(req.headers.get('host') ?? new URL(req.url).host);

    if (!host || !hosts.map((h) => hostnameOf(h) ?? h.toLowerCase()).includes(host))
      return 'Forbidden: Host not allowed';
  }

  const allowed = options?.allowedOrigins === undefined ? LOCAL : options.allowedOrigins;
  const origin = req.headers.get('origin');

  if (allowed === false || origin === null) return undefined;

  // An opaque origin (a file:// page, a sandboxed iframe): allowed only by the entry `null`,
  // which names no host (a host called `null` isn't let in by it).
  if (origin === 'null')
    return allowed.includes('null') ? undefined : 'Forbidden: Origin not allowed';

  const name = originName(origin);
  const names = allowed.filter((h) => h !== 'null').map((h) => hostnameOf(h) ?? h.toLowerCase());

  // Entries may be written as origins (`https://app.example.com:8443`): only the hostname counts.
  if (!name || !names.includes(name)) return 'Forbidden: Origin not allowed';

  return undefined;
}
