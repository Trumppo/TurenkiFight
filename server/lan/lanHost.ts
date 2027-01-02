import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  DEFAULT_MATCH_HOST,
  DEFAULT_MATCH_PORT,
  parseRoomCode,
  parseServeMatchArgs,
  startMatchServer,
  type MatchServerHandle,
  type MatchServerOptions,
  type ServeMatchCliOptions,
} from '../ws/matchServer';
import { assertPortFree } from '../ws/portCheck';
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

/**
 * `TF_ROOM_CODE` sets the room code without putting it in the process list, for
 * an unattended host. An explicit `--room` still wins.
 */
export function parseServeLanArgs(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>> = {},
): ServeMatchCliOptions {
  const options = parseServeMatchArgs([...LAN_DEFAULT_ARGS, ...argv]);
  const code = env.TF_ROOM_CODE;
  if (options.roomCode !== null || options.help || !code) return options;
  // A rejected value is not echoed: it goes to a log.
  try {
    return { ...options, roomCode: parseRoomCode(code) };
  } catch {
    throw new Error('TF_ROOM_CODE must be 4-12 letters or digits');
  }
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
    '  --room=<code>        Require this room code (default: TF_ROOM_CODE, else no code)',
    '  --input-hold=<ticks> Repeat late input (default 6; 0 switches it off)',
    '  --cert=<pem> --key=<pem>   Serve https/wss with your own certificate',
    '  --allow-origin=<url> Also accept an online page served elsewhere (repeatable)',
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

export async function startLanHost(
  root: string,
  options: MatchServerOptions,
): Promise<MatchServerHandle> {
  assertBuiltClient(root);
  await assertPortFree(options.host ?? DEFAULT_MATCH_HOST, options.port ?? DEFAULT_MATCH_PORT,
    'host-lan.cmd --port=9000 (or npm run serve:lan -- --port=9000)');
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
