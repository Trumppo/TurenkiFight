import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { NetworkInterfaceInfo } from 'node:os';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { SessionClientHandlers } from '../src/game/networking/wsSessionClient';
import { lanAddressCandidates } from '../server/lan/lanAddresses';
import { lanHostBanner, parseServeLanArgs, startLanHost } from '../server/lan/lanHost';
import { matchHostMeta, resolveStaticPath } from '../server/lan/staticFiles';
import type { MatchServerHandle } from '../server/ws/matchServer';
import { openNodeSession, type NodeSession } from '../server/ws/nodeWsClient';

/**
 * LAN host: one port for the built client and the match server. A small fake
 * build stands in for `dist/`; the browser spec covers the real one.
 */

let base: string;
let root: string;
let server: MatchServerHandle | null = null;
const clients: NodeSession[] = [];

beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), 'turenki-lan-'));
  root = join(base, 'dist');
  await mkdir(join(root, 'assets'), { recursive: true });
  await writeFile(join(base, 'secret.txt'), 'TOP SECRET');
  await writeFile(join(root, '.env'), 'TOP SECRET');
  await writeFile(join(root, 'index.html'), '<!doctype html><html><head></head><body>title</body></html>');
  await writeFile(join(root, 'online.html'), '<!doctype html><html><head></head><body>online</body></html>');
  await writeFile(join(root, 'assets', 'app.js'), 'export const ok = 1;');
});

afterEach(async () => {
  for (const client of clients.splice(0)) client.close();
  await server?.close();
  server = null;
});

afterAll(async () => {
  await rm(base, { recursive: true, force: true });
});

describe('room code from the environment', () => {
  it('uses TF_ROOM_CODE unless --room is given, and never echoes a bad one', () => {
    expect(parseServeLanArgs([], { TF_ROOM_CODE: 'abcde' }).roomCode).toBe('ABCDE');
    expect(parseServeLanArgs(['--room=FGHJK'], { TF_ROOM_CODE: 'ABCDE' }).roomCode).toBe('FGHJK');
    expect(parseServeLanArgs([], { TF_ROOM_CODE: '' }).roomCode).toBeNull();
    expect(() => parseServeLanArgs([], { TF_ROOM_CODE: 'no!' })).toThrow(/^TF_ROOM_CODE must be/);
  });
});

async function host(): Promise<MatchServerHandle> {
  server = await startLanHost(root, { host: '127.0.0.1', port: 0, roomCode: 'ABCDE' });
  return server;
}

type Reply = { status: number; type: string; body: string };

/** Sends the request target verbatim; `fetch` would normalise dot segments. */
function get(port: number, path: string, method = 'GET'): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const outgoing = request({ host: '127.0.0.1', port, path, method, agent: false }, response => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', (chunk: string) => { body += chunk; });
      response.on('end', () => resolve({
        status: response.statusCode ?? 0,
        type: String(response.headers['content-type'] ?? ''),
        body,
      }));
    });
    outgoing.on('error', reject);
    outgoing.end();
  });
}

async function waitFor(label: string, check: () => boolean): Promise<void> {
  const startedAt = Date.now();
  while (!check()) {
    if (Date.now() - startedAt > 5000) throw new Error(`Timed out waiting for ${label}`);
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}

async function connect(port: number, handlers: SessionClientHandlers = {}): Promise<NodeSession> {
  const client = await openNodeSession({ url: `ws://127.0.0.1:${port}`, handlers });
  clients.push(client);
  return client;
}

describe('LAN host static files', () => {
  it('serves the build over HTTP on the match port and marks its pages', async () => {
    const { port } = await host();
    for (const path of ['/', '/index.html', '/online.html?action=join']) {
      const page = await get(port, path);
      expect(page.status).toBe(200);
      expect(page.type).toContain('text/html');
      expect(page.body).toContain(matchHostMeta(true));
    }
    const script = await get(port, '/assets/app.js');
    expect(script).toMatchObject({ status: 200, body: 'export const ok = 1;' });
    expect(script.type).toContain('text/javascript');
    expect((await get(port, '/assets/app.js', 'HEAD')).body).toBe('');
    expect((await get(port, '/assets/app.js', 'POST')).status).toBe(405);
    expect((await get(port, '/missing.js')).status).toBe(404);
    expect((await get(port, '/assets')).status).toBe(404);
  });

  it('cannot read outside the build directory', async () => {
    const { port } = await host();
    for (const path of [
      '/../secret.txt',
      '/assets/../../secret.txt',
      '/%2e%2e/secret.txt',
      '/%2e%2e%2fsecret.txt',
      '/..%5csecret.txt',
      '/assets/..%2f..%2fsecret.txt',
      '/%252e%252e/secret.txt',
      '//../secret.txt',
      `/${join(base, 'secret.txt').replace(/\\/g, '/')}`,
      '/C:/Windows/win.ini',
      '/secret.txt%00.js',
      '/.env',
      '/%E0%A4%A',
    ]) {
      const reply = await get(port, path);
      expect(reply.status, path).toBe(404);
      expect(reply.body, path).not.toContain('TOP SECRET');
    }
    expect(resolveStaticPath(root, '/assets/app.js')).toBe(join(root, 'assets', 'app.js'));
    expect(resolveStaticPath(root, '/../secret.txt')).toBeNull();
    expect(resolveStaticPath(root, 'http://example.test/x')).toBeNull();
  });

  it('refuses to start without a built client', async () => {
    await expect(startLanHost(join(base, 'nowhere'), { host: '127.0.0.1', port: 0 }))
      .rejects.toThrow(/npm run build/);
  });

  it('says what to do when the port is taken instead of crashing', async () => {
    const other = createServer();
    await new Promise<void>(resolve => other.listen(0, '127.0.0.1', resolve));
    const { port } = other.address() as AddressInfo;
    try {
      // A wildcard bind would succeed beside this on Windows and lose the host's own browser.
      for (const address of ['127.0.0.1', '0.0.0.0']) {
        await expect(startLanHost(root, { host: address, port }))
          .rejects.toThrow(new RegExp(`Port ${port} is already in use.*--port=`));
      }
    } finally {
      await new Promise(resolve => other.close(resolve));
    }
    // The check itself leaves the port free.
    server = await startLanHost(root, { host: '127.0.0.1', port });
    expect(server.port).toBe(port);
  });
});

describe('LAN host room lifecycle', () => {
  it('opens a fresh lobby after the room host leaves, without a restart', async () => {
    const handle = await host();
    const closed: string[] = [];
    const first = await connect(handle.port, { onSessionClosed: reason => closed.push(`first:${reason}`) });
    first.client.join(['P1'], 'ABCDE', { mode: 'deathmatch', arena: 'mesku', playerCount: 2, durationMinutes: 1 });
    await waitFor('first join', () => first.client.sessionState === 'joined');
    const guest = await connect(handle.port, { onSessionClosed: reason => closed.push(`guest:${reason}`) });
    guest.client.join(['P2'], 'ABCDE');
    await waitFor('guest join', () => guest.client.sessionState === 'joined');
    const oldRoom = handle.room;

    first.client.leave();
    // The guest takes the room over; it recycles once nobody is left.
    await waitFor('handover', () => handle.room.playerCount === 1);
    expect(handle.room).toBe(oldRoom);
    expect(closed).toEqual([]);
    const late = await connect(handle.port);
    late.client.join(['P1'], 'ABCDE');
    await waitFor('late join', () => late.client.sessionState === 'joined');
    late.close();
    await waitFor('late drop', () => handle.room.playerCount === 1);
    guest.client.leave();
    await waitFor('recycled', () => handle.room !== oldRoom);
    await guest.closed;
    expect(closed).toContain('guest:host-lost');
    expect(handle.room.phase).toBe('lobby');
    expect(handle.room.playerCount).toBe(0);
    // The new room has the full capacity again, not the previous room's two.
    expect(handle.room.configuredPlayerIds).toHaveLength(4);

    const next = await connect(handle.port);
    next.client.join(['P3'], 'ABCDE', { mode: 'score-brawl', arena: 'station', playerCount: 3, durationMinutes: 2 });
    await waitFor('new room', () => next.client.sessionState === 'joined');
    expect(handle.room.configuredPlayerIds).toEqual(['P1', 'P2', 'P3']);
    expect(handle.room.hostConnectionId).not.toBeNull();
    // A dropped socket recycles the same way as LEAVE.
    const before = handle.room;
    next.close();
    await waitFor('recycle after drop', () => handle.room !== before);
    expect(handle.room.phase).toBe('lobby');
  });
});

describe('LAN host options and addresses', () => {
  it('defaults to a LAN bind with browser-driven start and rematch', () => {
    expect(parseServeLanArgs([])).toMatchObject({
      host: '0.0.0.0', port: 8787, startMode: 'manual', rematch: true, cert: null,
    });
    expect(parseServeLanArgs([]).playerIds).toHaveLength(8);
    expect(parseServeLanArgs(['--port=9000', '--host=127.0.0.1', '--players=2']))
      .toMatchObject({ port: 9000, host: '127.0.0.1', playerIds: ['P1', 'P2'] });
  });

  it('lists a real private LAN address before virtual and VPN adapters', () => {
    const entry = (address: string, mac = 'aa:bb:cc:dd:ee:ff', internal = false): NetworkInterfaceInfo => ({
      address, mac, internal, family: 'IPv4', netmask: '255.255.255.0', cidr: null,
    });
    const candidates = lanAddressCandidates({
      'Loopback Pseudo-Interface 1': [entry('127.0.0.1', '00:00:00:00:00:00', true)],
      Tailscale: [entry('100.104.106.36')],
      'vEthernet (WSL)': [entry('172.18.32.1')],
      'Ethernet 4': [entry('192.168.56.1', '0a:00:27:00:00:04')],
      'Ethernet 3': [entry('169.254.157.73')],
      'Wi-Fi': [entry('10.0.0.7')],
      'Ethernet 2': [entry('192.168.1.134')],
    });
    expect(candidates.map(candidate => [candidate.address, candidate.kind])).toEqual([
      ['192.168.1.134', 'lan'],
      ['10.0.0.7', 'lan'],
      ['192.168.56.1', 'virtual'],
      ['172.18.32.1', 'virtual'],
      ['100.104.106.36', 'vpn'],
    ]);
    const banner = lanHostBanner({ host: '0.0.0.0', port: 8787, secure: false, roomCode: 'ABCDE' }, candidates)
      .join('\n');
    expect(banner).toContain('http://192.168.1.134:8787/');
    expect(banner).toContain('http://100.104.106.36:8787/');
    expect(banner).toContain('ABCDE');
  });
});
