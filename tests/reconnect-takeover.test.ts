import WebSocket from 'ws';
import { afterEach, describe, expect, it } from 'vitest';
import { encodeClientEnvelope, type ClientSessionEnvelope } from '../src/game/session/sessionEnvelope';
import { decodeWsServerMessage, type WsServerMessage } from '../src/game/networking/wsMessages';
import { AuthoritativeWsSession } from '../server/ws/authoritativeWsSession';
import { startMatchServer, type MatchServerHandle } from '../server/ws/matchServer';

/**
 * RECONNECT-TAKEOVER: a hung connection keeps its seat until the heartbeat
 * drops it. A join with the same rejoin token replaces it; nobody else can.
 */

const CODE = 'TAKEOVER';
const TOKEN = 'a'.repeat(32);
const HOST_TOKEN = 'b'.repeat(32);
const OTHER_TOKEN = 'c'.repeat(32);

type JoinOptions = { token?: string; code?: string; playerIds?: string[] };

const join = ({ token, code = CODE, playerIds }: JoinOptions = {}): string => encodeClientEnvelope({
  version: 1,
  kind: 'join-request',
  sequence: 1,
  roomCode: code,
  ...(token === undefined ? {} : { rejoinToken: token }),
  ...(playerIds === undefined ? { autoSlot: true, playerIds: [] } : { playerIds }),
} as ClientSessionEnvelope);

/** A join addressed to `roomId`, which may be another room. */
const joinIn = (roomId: string, token: string, playerIds: string[]): string => encodeClientEnvelope({
  version: 1,
  kind: 'join-request',
  sequence: 1,
  roomId,
  roomCode: CODE,
  rejoinToken: token,
  playerIds,
} as ClientSessionEnvelope);

const input = (playerId: string, sequence: number, tick: number): string => encodeClientEnvelope({
  version: 1,
  kind: 'input',
  sequence,
  targetTick: tick,
  frame: { version: 1, tick, inputs: [{ playerId, moveX: 1, moveY: 0, jump: false }] },
});

/* Session: who may take what. */

function session() {
  const sent: { target: string | null; message: WsServerMessage }[] = [];
  const room = new AuthoritativeWsSession({
    roomCode: CODE,
    playerIds: ['P1', 'P2'],
    openingCountdown: false,
    rejoinWindowMs: 30_000,
    onOutgoing: (target, message) => sent.push({ target, message }),
  });
  const open = (id: string, options?: JoinOptions) => {
    room.addConnection(id);
    if (options) room.handleMessage(id, join(options));
  };
  const lastError = (id: string) => sent.filter(entry => entry.target === id && entry.message.kind === 'error')
    .at(-1)?.message;
  open('host', { token: HOST_TOKEN, playerIds: ['P1'] });
  open('guest', { token: TOKEN, playerIds: ['P2'] });
  return { room, open, lastError };
}

describe('seat takeover rules', () => {
  it('names only the holder of the exact token, with the right room code', () => {
    const { room, open } = session();
    open('new');
    expect(room.resumeHolders('new', join({ token: TOKEN }))).toEqual(['guest']);
    expect(room.resumeHolders('new', join({ token: TOKEN, playerIds: ['P2'] }))).toEqual(['guest']);
    expect(room.resumeHolders('new', join())).toEqual([]);
    expect(room.resumeHolders('new', join({ token: OTHER_TOKEN }))).toEqual([]);
    expect(room.resumeHolders('new', join({ token: TOKEN, code: 'WRONGCODE' }))).toEqual([]);
    expect(room.resumeHolders('new', join({ token: TOKEN, playerIds: ['P1'] }))).toEqual([]);
    expect(room.resumeHolders('guest', join({ token: HOST_TOKEN }))).toEqual([]);
  });

  it('ignores a takeover that the join itself does not justify', () => {
    const { room, open } = session();
    room.beginMatch();
    open('thief');
    for (const attempt of [
      join({ token: OTHER_TOKEN }),
      join({ playerIds: ['P2'] }),
      join({ token: TOKEN, code: 'WRONGCODE' }),
    ]) {
      expect(room.handleMessage('thief', attempt, 'guest')).toBeNull();
      expect(room.isJoined('guest')).toBe(true);
      expect(room.isJoined('thief')).toBe(false);
    }
    // The token does not reach another player's seat either.
    expect(room.handleMessage('thief', join({ token: TOKEN }), 'host')).toBeNull();
    expect(room.hostConnectionId).toBe('host');
    expect(room.isJoined('host')).toBe(true);
  });

  it('moves the seat mid-match and silences the old connection', () => {
    const { room, open } = session();
    room.beginMatch();
    room.stepOnce();
    open('new');
    expect(room.handleMessage('new', join({ token: TOKEN }), 'guest')?.accepted).toBe(true);
    expect(room.isJoined('new')).toBe(true);
    expect(room.playerCount).toBe(2);
    expect(room.connectionCount).toBe(2);
    expect(room.handleMessage('guest', input('P2', 2, room.tick))).toBeNull();
    // The late close of the replaced socket must not release anything.
    expect(room.disconnect('guest')).toEqual([]);
    expect(room.reservationCount).toBe(0);
    expect(room.handleMessage('new', input('P2', 2, room.tick))?.accepted).toBe(true);
  });

  it('keeps host authority with the same player', () => {
    const { room, open } = session();
    room.beginMatch();
    open('new');
    expect(room.handleMessage('new', join({ token: HOST_TOKEN }), 'host')?.accepted).toBe(true);
    expect(room.hostConnectionId).toBe('new');
    room.disconnect('host');
    expect(room.phase).toBe('running');
  });

  it('says the seat is still connected instead of "join before the next match"', () => {
    const { room, open, lastError } = session();
    room.beginMatch();
    open('tab', { token: TOKEN });
    expect(lastError('tab')).toMatchObject({ code: 'seat-in-use' });
    open('slot', { token: TOKEN, playerIds: ['P2'] });
    expect(lastError('slot')).toMatchObject({ code: 'seat-in-use' });
    open('stranger', { token: OTHER_TOKEN });
    expect(lastError('stranger')).toMatchObject({ code: 'match-started' });
  });

  it('refuses a takeover addressed to another room before the holder is detached', () => {
    const { room, open, lastError } = session();
    room.beginMatch();
    room.stepOnce();
    open('new');
    // The token and room code are right; only the envelope's room differs. The
    // running match refuses it as a live seat, and the holder is never detached.
    expect(room.handleMessage('new', joinIn('other-room', TOKEN, ['P2']), 'guest')).toBeNull();
    expect(lastError('new')).toMatchObject({ code: 'seat-in-use' });
    expect(room.isJoined('guest')).toBe(true);
    expect(room.isJoined('new')).toBe(false);
    expect(room.reservationCount).toBe(0);
    // The holder's sequence domain and seat are intact: its input still lands.
    expect(room.handleMessage('guest', input('P2', 2, room.tick))?.accepted).toBe(true);
  });
});

describe('connection registration after reservation expiry', () => {
  it('does not register a connection into a room that the expiry has just closed', () => {
    let now = 0;
    const room = new AuthoritativeWsSession({
      roomCode: CODE,
      playerIds: ['P1'],
      openingCountdown: false,
      hostSuccession: true,
      rejoinWindowMs: 1000,
      now: () => now,
      onOutgoing: () => undefined,
    });
    room.addConnection('host');
    room.handleMessage('host', join({ token: HOST_TOKEN, playerIds: ['P1'] }));
    expect(room.beginMatch()).toBe(true);
    // The last connected player drops: the seat is held, nobody is left in the room.
    room.disconnect('host');
    expect(room.reservationCount).toBe(1);
    expect(room.phase).toBe('running');
    now = 1000;
    expect(() => room.addConnection('late')).toThrow('Session is closed');
    expect(room.phase).toBe('closed');
    expect(room.connectionCount).toBe(0);
  });
});

/* Real loopback sockets: hung against live. */

type Client = { socket: WebSocket; messages: WsServerMessage[]; closed: Promise<number> };

const servers: MatchServerHandle[] = [];
const sockets: WebSocket[] = [];

afterEach(async () => {
  for (const socket of sockets.splice(0)) socket.terminate();
  for (const server of servers.splice(0)) await server.close();
});

async function waitFor(label: string, check: () => unknown, timeoutMs = 5000): Promise<void> {
  const startedAt = Date.now();
  while (!check()) {
    if (Date.now() - startedAt > timeoutMs) throw new Error(`Timed out waiting for ${label}`);
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}

async function client(server: MatchServerHandle, options: JoinOptions): Promise<Client> {
  const socket = new WebSocket(server.url!);
  sockets.push(socket);
  const messages: WsServerMessage[] = [];
  socket.on('message', data => messages.push(decodeWsServerMessage(data.toString())));
  socket.on('error', () => undefined);
  const closed = new Promise<number>(resolve => socket.once('close', code => resolve(code)));
  await new Promise(resolve => socket.once('open', resolve));
  socket.send(join(options));
  return { socket, messages, closed };
}

const joined = (peer: Client) => peer.messages.find(message => message.kind === 'join-result');

async function running() {
  const server = await startMatchServer({
    host: '127.0.0.1', port: 0, playerIds: ['P1', 'P2'], roomCode: CODE,
    startMode: 'manual', firstTickDelayMs: 0, log: () => undefined,
  });
  servers.push(server);
  const host = await client(server, { token: HOST_TOKEN, playerIds: ['P1'] });
  await waitFor('host seat', () => joined(host));
  const guest = await client(server, { token: TOKEN });
  await waitFor('guest seat', () => joined(guest));
  await waitFor('full roster', () => server.start().started);
  return { server, host, guest };
}

describe('seat takeover over real sockets', () => {
  it('replaces a hung guest in under 2 s and closes its socket', async () => {
    const { server, guest } = await running();
    guest.socket.pause(); // no pong, no close frame
    const startedAt = Date.now();
    const again = await client(server, { token: TOKEN });
    await waitFor('resumed seat', () => joined(again));
    expect(Date.now() - startedAt).toBeLessThan(2000);
    expect(joined(again)).toMatchObject({ accepted: true, playerIds: ['P2'] });
    expect(server.room.playerCount).toBe(2);
    expect(server.room.connectionCount).toBe(2);
    await waitFor('snapshots', () => again.messages.some(message => message.kind === 'snapshot'));
    guest.socket.resume();
    await guest.closed;
    expect(server.room.isJoined(server.room.hostConnectionId!)).toBe(true);
    expect(server.room.playerCount).toBe(2);
    expect(server.room.reservationCount).toBe(0);
  });

  it('keeps a live seat when a second page uses the same token', async () => {
    const { server, guest } = await running();
    const tab = await client(server, { token: TOKEN });
    await waitFor('refusal', () => tab.messages.find(message => message.kind === 'error'));
    expect(tab.messages.find(message => message.kind === 'error')).toMatchObject({ code: 'seat-in-use' });
    expect(guest.socket.readyState).toBe(WebSocket.OPEN);
    expect(server.room.playerCount).toBe(2);
  });

  it('does not let another token take a hung seat', async () => {
    const { server, guest } = await running();
    guest.socket.pause();
    const thief = await client(server, { token: OTHER_TOKEN, playerIds: ['P2'] });
    await waitFor('refusal', () => thief.messages.find(message => message.kind === 'error'));
    expect(joined(thief)).toBeUndefined();
    expect(server.room.connectionCount).toBe(3);
  });
});
