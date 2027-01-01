import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { connect as tcpConnect, type AddressInfo, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { OnlineMatchController } from '../src/game/networking/onlineMatchController';
import { isPageHostServer, serverAddressKey } from '../src/game/networking/wsEndpoint';
import { encodeClientEnvelope } from '../src/game/session/sessionEnvelope';
import { createStaticHandler } from '../server/lan/staticFiles';
import { isAllowedOrigin, PUBLISHED_CLIENT_ORIGIN } from '../server/ws/originPolicy';
import {
  parseServeMatchArgs, startMatchServer, type MatchServerHandle, type MatchServerOptions,
} from '../server/ws/matchServer';
import { startWsServer } from '../server/ws/wsServer';

const ROOM = 'QZXWV7';
const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function waitFor(label: string, check: () => boolean): Promise<void> {
  const startedAt = Date.now();
  while (!check()) {
    if (Date.now() - startedAt > 8000) throw new Error(`Timed out waiting for ${label}`);
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}

async function start(options: MatchServerOptions = {}): Promise<MatchServerHandle> {
  const server = await startMatchServer({ port: 0, roomCode: ROOM, startMode: 'manual', ...options });
  cleanups.push(() => server.close());
  return server;
}

type Client = { socket: WebSocket; closed: () => string | null };

async function open(port: number, headers: Record<string, string> = {}): Promise<Client> {
  const socket = new WebSocket(`ws://127.0.0.1:${port}`, { headers });
  let closed: string | null = null;
  socket.on('close', (_code, reason) => { closed = reason.toString(); });
  cleanups.push(() => socket.terminate());
  await new Promise<void>((resolve, reject) => {
    socket.once('open', () => resolve());
    socket.once('error', reject);
  });
  return { socket, closed: () => closed };
}

const joinMessage = (playerId: string, code = ROOM, sequence = 1): string =>
  encodeClientEnvelope({
    version: 1, kind: 'join-request', roomId: 'match', sequence, roomCode: code, playerIds: [playerId],
    rejoinToken: `token-of-${playerId}`.padEnd(32, '0'),
  } as never);

/** A peer that completes the upgrade and then never answers a close frame. */
async function rawPeer(port: number): Promise<{ socket: Socket; ended: () => boolean }> {
  const socket = tcpConnect({ port, host: '127.0.0.1', allowHalfOpen: true });
  cleanups.push(() => socket.destroy());
  let ended = false;
  for (const event of ['end', 'close', 'error']) socket.on(event, () => { ended = true; });
  await new Promise<void>(resolve => {
    socket.once('data', () => resolve());
    socket.once('connect', () => socket.write('GET / HTTP/1.1\r\nHost: localhost\r\nUpgrade: websocket\r\n' +
      'Connection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n'));
  });
  return { socket, ended: () => ended };
}

/** A short masked client frame with an all-zero mask. */
function frame(opcode: number, payload: string): Buffer {
  const body = Buffer.from(payload);
  const length = body.length < 126 ? [0x80 | body.length] : [0x80 | 126, body.length >> 8, body.length & 255];
  return Buffer.concat([Buffer.from([0x80 | opcode, ...length, 0, 0, 0, 0]), body]);
}

describe('connections without a seat', () => {
  it('make room for a newer one, so a dropped player can return to a held seat', async () => {
    const server = await start({ playerIds: ['P1', 'P2'], startDelayMs: 0, firstTickDelayMs: 0, startMode: 'auto' });
    const host = await open(server.port);
    host.socket.send(joinMessage('P1'));
    const guest = await open(server.port);
    guest.socket.send(joinMessage('P2'));
    await waitFor('the match', () => server.room.phase === 'running');
    guest.socket.terminate();
    await waitFor('the held seat', () => server.room.reservedPlayerIds.length === 1);
    const idle = [await open(server.port), await open(server.port), await open(server.port)];
    const back = await open(server.port);
    back.socket.send(joinMessage('P2'));
    await waitFor('the seat to be resumed', () => server.room.reservedPlayerIds.length === 0);
    await waitFor('the oldest idle socket to go', () => idle[0]!.closed() !== null);
    expect(idle[0]!.closed()).toContain('newer connection');
    expect(idle[2]!.closed()).toBeNull();
    expect(host.closed()).toBeNull();
  });

  it('have a quota of their own, and seated ones are never evicted for it', async () => {
    const server = await startWsServer({ port: 0, tickMode: 'manual', maxUnjoinedConnections: 2 });
    cleanups.push(() => server.close());
    const first = await open(server.port);
    const second = await open(server.port);
    await open(server.port);
    await waitFor('the eviction', () => first.closed() !== null);
    expect(second.closed()).toBeNull();
    expect(server.room.connectionCount).toBe(2);
  });

  it('are still refused when every socket holds a seat', async () => {
    const server = await start({ playerIds: ['P1'], connectionMargin: 0 });
    const seated = await open(server.port);
    seated.socket.send(joinMessage('P1'));
    await waitFor('the seat', () => server.room.playerCount === 1);
    const extra = await open(server.port);
    await waitFor('the refusal', () => extra.closed() !== null);
    expect(extra.closed()).toContain('connection limit');
    expect(seated.closed()).toBeNull();
  });
});

describe('a peer the server let go', () => {
  it('is not read any more and is cut off without a close handshake', async () => {
    const server = await start();
    const peer = await rawPeer(server.port);
    const parse = JSON.parse;
    let parsed = 0;
    const spy = vi.spyOn(JSON, 'parse').mockImplementation((text, reviver) => {
      if (text.includes('late-frame')) parsed += 1;
      return parse(text, reviver) as unknown;
    });
    cleanups.push(() => spy.mockRestore());
    peer.socket.write(Buffer.concat([
      frame(1, joinMessage('P1', 'WRONG7')),
      ...Array.from({ length: 300 }, () => frame(1, '{"kind":"late-frame"}')),
    ]));
    await waitFor('the socket to be terminated', peer.ended);
    expect(parsed).toBe(0);
  });

  it('is dropped when it stops reading', async () => {
    const server = await startWsServer({ port: 0, tickMode: 'manual', maxBufferedBytes: 1024 });
    cleanups.push(() => server.close());
    const write = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    cleanups.push(() => write.mockRestore());
    const peer = await rawPeer(server.port);
    await waitFor('registration', () => server.room.connectionCount === 1);
    peer.socket.pause();
    const pings = Buffer.concat(Array.from({ length: 1000 }, () => frame(9, 'x'.repeat(125))));
    for (let round = 0; round < 500 && server.room.connectionCount > 0; round++) {
      peer.socket.write(pings);
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    await waitFor('the drop', () => server.room.connectionCount === 0);
  }, 20_000);
});

describe('page origin', () => {
  const listed = new Set([PUBLISHED_CLIENT_ORIGIN]);

  it('accepts the server host, the own computer, listed pages and non-browser clients', () => {
    for (const origin of [undefined, 'http://192.168.1.20:8787', 'http://192.168.1.20:5173', 'http://localhost:5173',
      'http://127.0.0.1:4173', 'http://[::1]:5173', PUBLISHED_CLIENT_ORIGIN]) {
      expect(isAllowedOrigin(origin, '192.168.1.20:8787', listed), String(origin)).toBe(true);
    }
    for (const origin of ['https://other.example', 'null', 'file://', 'http://127.0.0.1.other.example']) {
      expect(isAllowedOrigin(origin, '192.168.1.20:8787', listed), origin).toBe(false);
    }
  });

  it('is enforced on the upgrade, with --allow-origin adding to the list', async () => {
    const options = parseServeMatchArgs(['--allow-origin=https://Game.example/']);
    expect(options.allowedOrigins).toEqual(['https://game.example']);
    expect(() => parseServeMatchArgs(['--allow-origin=game.example'])).toThrow(/Invalid origin/);
    const server = await start({ allowedOrigins: options.allowedOrigins });
    await expect(open(server.port, { Origin: 'https://other.example' })).rejects.toThrow(/403/);
    await open(server.port, { Origin: 'https://game.example' });
    await open(server.port, { Origin: `http://127.0.0.1:${server.port}` });
  });
});

describe('what the browser page gives a server', () => {
  it('connects from a link on its own only to the page host', () => {
    expect(isPageHostServer('ws://192.168.1.20:8787', '192.168.1.20')).toBe(true);
    expect(isPageHostServer('ws://127.0.0.1:8787', 'localhost')).toBe(true);
    expect(isPageHostServer('wss://other.example', 'trumppo.github.io')).toBe(false);
    expect(isPageHostServer('ws://127.0.0.1:8787', 'trumppo.github.io')).toBe(false);
  });

  it('sends each server only the rejoin token stored for its address', () => {
    const sent: string[] = [];
    const controller = new OnlineMatchController({
      rejoinTokenFor: server => server.replace(/\W/g, '').padEnd(32, '0'),
      socketFactory: (_url, handlers) => {
        queueMicrotask(() => handlers.onOpen());
        return { send: data => sent.push(String(data)), close: () => undefined };
      },
    });
    cleanups.push(() => controller.disconnect());
    const tokens = async (url: string): Promise<string> => {
      sent.length = 0;
      controller.connect({ url });
      await waitFor('the join', () => sent.length > 0);
      controller.disconnect();
      return (JSON.parse(sent[0]!) as { rejoinToken: string }).rejoinToken;
    };
    expect(serverAddressKey('ws://Host.example:8787/x?y=1')).toBe('ws://host.example:8787');
    return tokens('ws://one.example:1').then(async first => {
      expect(await tokens('ws://two.example:1')).not.toBe(first);
      expect(await tokens('ws://one.example:1/')).toBe(first);
    });
  });
});

describe('static files', () => {
  it('does not serve a hidden file reached through a link with a plain name', async () => {
    const root = mkdtempSync(join(tmpdir(), 'tf-static-'));
    cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    mkdirSync(join(root, '.hidden'));
    writeFileSync(join(root, '.hidden', 'note.txt'), 'not served');
    writeFileSync(join(root, 'plain.txt'), 'served');
    symlinkSync(join(root, '.hidden'), join(root, 'linked'), 'junction');
    const server = createServer(createStaticHandler(root));
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    cleanups.push(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    expect((await fetch(`${base}/plain.txt`)).status).toBe(200);
    expect((await fetch(`${base}/linked/note.txt`)).status).toBe(404);
  });
});
