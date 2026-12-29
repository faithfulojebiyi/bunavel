import type { McpHttpOptions } from '../interfaces/mcp-module-options.interface';

const LOCAL = ['localhost', '127.0.0.1', '[::1]'];

function hostnameOf(value: string): string | undefined {
  // A bare IPv6 address (`::1`) is bracketed, as URLs write it.
  if (/^[0-9a-f:]+$/i.test(value) && value.split(':').length > 2) value = `[${value}]`;

  try {
    return new URL(value.includes('://') ? value : `http://${value}`).hostname.toLowerCase();
  } catch {
    return undefined;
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
    const host = hostnameOf(req.headers.get('host') ?? new URL(req.url).host);

    if (!host || !hosts.map((h) => hostnameOf(h) ?? h.toLowerCase()).includes(host))
      return 'Forbidden: Host not allowed';
  }

  const allowed = options?.allowedOrigins === undefined ? LOCAL : options.allowedOrigins;
  const origin = req.headers.get('origin');

  if (allowed === false || origin === null) return undefined;

  const name = hostnameOf(origin);

  // Entries may be written as origins (`https://app.example.com:8443`): only the hostname counts.
  if (!name || !allowed.map((h) => hostnameOf(h) ?? h.toLowerCase()).includes(name))
    return 'Forbidden: Origin not allowed';

  return undefined;
}
