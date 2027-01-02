import { createReadStream } from 'node:fs';
import { readFile, realpath, stat } from 'node:fs/promises';
import type { IncomingMessage, RequestListener, ServerResponse } from 'node:http';
import { extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream';

/**
 * Read-only static file serving for the built browser client, sharing one port
 * with the match WebSocket. Only regular files inside the build directory are
 * ever returned.
 */

/**
 * Marker injected into served HTML. The online page uses it to talk to the host
 * that served it, to let the server pick the slot and to ask for a room code
 * only when one is enforced; Vite dev and GitHub Pages never carry it.
 */
export function matchHostMeta(roomCodeRequired: boolean): string {
  return '<meta name="turenkifight-match-host" content="same-origin" ' +
    `data-room-code="${roomCodeRequired ? 'required' : 'none'}" />`;
}

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.wav': 'audio/wav',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
};

/**
 * Maps a request target to a path below `root`, or null when the target is not
 * an acceptable file name. Dot segments, hidden files, backslashes, drive or
 * stream separators and NUL bytes are rejected after percent-decoding.
 */
export function resolveStaticPath(root: string, requestUrl: string): string | null {
  const rawPath = requestUrl.split(/[?#]/, 1)[0] as string;
  if (!rawPath.startsWith('/')) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {
    return null;
  }
  if (/[\0\\:]/.test(decoded)) return null;
  const segments = decoded.split('/').filter(segment => segment.length > 0);
  if (segments.some(segment => segment.startsWith('.'))) return null;
  if (decoded.endsWith('/')) segments.push('index.html');
  return resolve(root, ...segments);
}

function isInside(root: string, target: string): boolean {
  const path = relative(root, target);
  return path.length > 0 && path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

function reply(response: ServerResponse, status: number, text: string, headers: Record<string, string> = {}): void {
  response.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', ...headers });
  response.end(text);
}

async function serve(
  root: string,
  meta: string,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    reply(response, 405, 'Method not allowed', { Allow: 'GET, HEAD' });
    return;
  }
  const requested = resolveStaticPath(root, request.url ?? '');
  if (requested === null) {
    reply(response, 404, 'Not found');
    return;
  }
  let file: string;
  let size: number;
  try {
    // Resolve links on both sides so a link inside the build cannot lead out,
    // and check the resolved name too: it may differ from the requested one.
    file = await realpath(requested);
    const realRoot = await realpath(root);
    if (!isInside(realRoot, file)) throw new Error('outside root');
    if (relative(realRoot, file).split(sep).some(segment => segment.startsWith('.'))) {
      throw new Error('hidden file');
    }
    const info = await stat(file);
    if (!info.isFile()) throw new Error('not a file');
    size = info.size;
  } catch {
    reply(response, 404, 'Not found');
    return;
  }

  const extension = extname(file).toLowerCase();
  const headers: Record<string, string | number> = {
    'Content-Type': CONTENT_TYPES[extension] ?? 'application/octet-stream',
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
  };

  if (extension === '.html') {
    const html = (await readFile(file, 'utf8')).replace('<head>', `<head>\n    ${meta}`);
    response.writeHead(200, { ...headers, 'Content-Length': Buffer.byteLength(html) });
    response.end(request.method === 'HEAD' ? undefined : html);
    return;
  }

  response.writeHead(200, { ...headers, 'Content-Length': size });
  if (request.method === 'HEAD') {
    response.end();
    return;
  }
  // `pipeline` closes the file and the response on an aborted download.
  pipeline(createReadStream(file), response, () => undefined);
}

export function createStaticHandler(root: string, roomCodeRequired = false): RequestListener {
  const meta = matchHostMeta(roomCodeRequired);
  return (request, response) => {
    serve(root, meta, request, response).catch(() => {
      if (response.headersSent) response.destroy();
      else reply(response, 500, 'Internal error');
    });
  };
}
