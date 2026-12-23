import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import {
  DEFAULT_MATCH_HOST,
  DEFAULT_MATCH_PORT,
  parseServeMatchArgs,
  startMatchServer,
  type MatchServerHandle,
  type MatchServerOptions,
  type ServeMatchCliOptions,
} from '../ws/matchServer';
import type { LanAddress } from './lanAddresses';
import { createStaticHandler } from './staticFiles';

/**
 * LAN host: the built client and the authoritative match server on one port.
 *
 * Differences from `serve:match` are defaults only, plus static serving and a
 * fresh lobby after the room host leaves. No room code is required unless one
 * is given with `--room`: the LAN is trusted. Authority, protocol and limits
 * are the same.
 */

/** Later flags override earlier ones, so every default stays overridable. */
export const LAN_DEFAULT_ARGS: readonly string[] = [
  '--host=0.0.0.0',
  '--players=8',
  '--start=manual',
  '--rematch',
];

export function parseServeLanArgs(argv: readonly string[]): ServeMatchCliOptions {
  return parseServeMatchArgs([...LAN_DEFAULT_ARGS, ...argv]);
}

export function serveLanUsage(): string {
  return [
    'Usage: npm run serve:lan -- [options]',
    '',
    'Builds the client, then serves it and the match server on one port.',
    '',
    'Options:',
    '  --port=<number>      Port for both the page and the match (default 8787)',
    '  --host=<address>     Bind address (default 0.0.0.0, every interface)',
    '  --players=<1-8>      Largest room the browser can create (default 8)',
    '  --snapshot-hz=<hz>   Snapshot rate 10, 20 or 30 (default 20)',
    '  --mode=<mode>        Server default mode; the room creator can choose another',
    '  --start=<mode>       manual (default): the room host presses HOST START',
    '  --room=<code>        Require this room code (default: no code)',
    '  --cert=<pem> --key=<pem>   Serve https/wss with your own certificate',
    '  --help               Show this text',
    '',
    'Type "quit" and press Enter, or press Ctrl+C, to stop.',
  ].join('\n');
}

export function assertBuiltClient(root: string): void {
  for (const page of ['index.html', 'online.html']) {
    if (!existsSync(join(root, page))) {
      throw new Error(`Built client not found (${join(root, page)}). Run "npm run build" first.`);
    }
  }
}

function probeListen(host: string, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen({ host, port, exclusive: true }, () => probe.close(() => resolve()));
  });
}

/**
 * Says why a port cannot be used before the server binds it, where the failure
 * would be a stack trace. A wildcard bind also checks loopback: Windows lets
 * another program keep 127.0.0.1, and the host's own browser would reach that.
 */
export async function assertPortFree(host: string, port: number): Promise<void> {
  if (port === 0) return;
  for (const address of host === '0.0.0.0' ? ['127.0.0.1', host] : [host]) {
    try {
      await probeListen(address, port);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'EADDRINUSE' && code !== 'EACCES') throw error;
      throw new Error(
        `Port ${port} ${code === 'EADDRINUSE' ? 'is already in use' : 'is not allowed on this computer'}. ` +
        (code === 'EADDRINUSE'
          ? 'TurenkiFight may already be running in another window: use that one, or close it first. '
          : '') +
        `To use another port: host-lan.cmd --port=9000 (or npm run serve:lan -- --port=9000).`);
    }
  }
}

export async function startLanHost(
  root: string,
  options: MatchServerOptions,
): Promise<MatchServerHandle> {
  assertBuiltClient(root);
  await assertPortFree(options.host ?? DEFAULT_MATCH_HOST, options.port ?? DEFAULT_MATCH_PORT);
  return startMatchServer({
    allowRematch: true,
    startMode: 'manual',
    ...options,
    httpHandler: createStaticHandler(root, options.roomCode !== undefined),
    recycleClosedRoom: true,
  });
}

/** The addresses an operator should hand out, as human-readable lines. */
export function lanHostBanner(info: {
  readonly host: string;
  readonly port: number;
  readonly secure: boolean;
  readonly roomCode: string | null;
}, candidates: readonly LanAddress[]): string[] {
  const scheme = info.secure ? 'https' : 'http';
  const page = (address: string): string => `${scheme}://${address}:${info.port}/`;
  const wildcard = info.host === '0.0.0.0' || info.host === '::';
  const lines = ['', 'TurenkiFight LAN host is running.'];
  if (!wildcard) {
    lines.push(`  Open:  ${page(info.host.includes(':') ? `[${info.host}]` : info.host)}`);
  } else {
    const [first, ...others] = candidates;
    if (first === undefined) {
      lines.push('  No network address found; only this computer can connect.');
    } else {
      lines.push(`  Open on every computer in the same network:  ${page(first.address)}   (${first.name})`);
    }
    lines.push(`  Open on this computer:                        ${page('127.0.0.1')}`);
    if (others.length > 0) {
      lines.push('  Other addresses, if the first one does not work:');
      for (const other of others) lines.push(`    ${page(other.address)}   (${other.name}, ${other.kind})`);
    }
  }
  if (info.roomCode !== null) lines.push(`  Room code: ${info.roomCode}`);
  lines.push('  Type "quit" and press Enter, or press Ctrl+C, to stop.', '');
  return lines;
}
