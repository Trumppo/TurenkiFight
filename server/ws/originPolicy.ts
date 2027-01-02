import { isLoopbackHost } from '../../src/game/networking/wsEndpoint';

/** Where this project's static client is published; its ONLINE page joins other people's servers. */
export const PUBLISHED_CLIENT_ORIGIN = 'https://trumppo.github.io';

/**
 * Whether a WebSocket upgrade may come from `origin`. Browsers always send
 * `Origin`; other clients (bots, the Node session client) send none and pass.
 * A page passes when it is served by the host it connects to, on any port (the
 * Vite dev server), from the visitor's own computer, or from a listed origin.
 * This stops an unrelated web page from using a visitor's browser to reach the
 * server; it is not authentication.
 */
export function isAllowedOrigin(
  origin: string | undefined,
  hostHeader: string | undefined,
  allowed: ReadonlySet<string>,
): boolean {
  if (origin === undefined || allowed.has(origin)) return true;
  try {
    const page = new URL(origin);
    if (page.protocol !== 'http:' && page.protocol !== 'https:') return false;
    return isLoopbackHost(page.hostname) ||
      (hostHeader !== undefined && new URL(`http://${hostHeader}`).hostname === page.hostname);
  } catch {
    return false; // Includes the opaque origin "null".
  }
}

/** Canonical form of an operator's `--allow-origin`, as a browser would send it. */
export function parseAllowedOrigin(raw: string): string {
  try {
    const url = new URL(raw);
    if ((url.protocol === 'http:' || url.protocol === 'https:') && url.pathname === '/' &&
        !url.search && !url.hash && !url.username && !url.password) return url.origin;
  } catch {
    // Reported below.
  }
  throw new Error(`Invalid origin: ${raw} (expected http(s)://host[:port])`);
}
