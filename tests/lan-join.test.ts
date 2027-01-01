import { afterEach, describe, expect, it } from 'vitest';
import { OnlineMatchController } from '../src/game/networking/onlineMatchController';
import type { WsServerMessage } from '../src/game/networking/wsMessages';
import {
  decodeClientEnvelope,
  encodeClientEnvelope,
  type ClientSessionEnvelope,
  type RoomConfiguration,
} from '../src/game/session/sessionEnvelope';
import { AuthoritativeWsSession, type WsSessionOptions } from '../server/ws/authoritativeWsSession';
import { startMatchServer, type MatchServerHandle } from '../server/ws/matchServer';

/** Joining with nothing but the host address: the server chooses the slot. */

const ROOM: RoomConfiguration = { mode: 'score-brawl', arena: 'mesku', playerCount: 2, durationMinutes: 1 };

function harness(options: WsSessionOptions = {}) {
  const messages: Array<{ target: string | null; message: WsServerMessage }> = [];
  let now = 0;
  const session = new AuthoritativeWsSession({
    playerIds: ['P1', 'P2', 'P3', 'P4'],
    now: () => now,
    onOutgoing: (target, message) => messages.push({ target, message }),
    ...options,
  });
  const sequences = new Map<string, number>();
  const send = (id: string, envelope: Record<string, unknown>) => {
    const sequence = (sequences.get(id) ?? 0) + 1;
    sequences.set(id, sequence);
    return session.handleMessage(id, encodeClientEnvelope(
      { version: 1, sequence, ...envelope } as unknown as ClientSessionEnvelope));
  };
  /** Connects, asks for any slot and returns the granted slot or the error code. */
  const join = (id: string, roomConfig?: RoomConfiguration, roomCode?: string, rejoinToken?: string): string => {
    session.addConnection(id);
    send(id, {
      kind: 'join-request',
      ...(roomCode === undefined ? {} : { roomCode }),
      playerIds: [],
      autoSlot: true,
      ...(roomConfig === undefined ? {} : { roomConfig }),
      ...(rejoinToken === undefined ? {} : { rejoinToken }),
    });
    for (const { target, message } of [...messages].reverse()) {
      if (target !== id) continue;
      if (message.kind === 'join-result') return message.playerIds.join();
      if (message.kind === 'error') return message.code;
    }
    throw new Error(`No reply for ${id}`);
  };
  const startMatch = (...ids: string[]) => {
    for (const id of ids) send(id, { kind: 'ready-request' });
    send(ids[0] as string, { kind: 'start-request' });
  };
  return { session, send, join, startMatch, advance: (ms: number) => { now += ms; } };
}

describe('automatic slot envelope', () => {
  it('has one canonical form and cannot also name a slot', () => {
    const wire = '{"version":1,"kind":"join-request","sequence":1,"playerIds":[],"autoSlot":true}';
    const envelope = decodeClientEnvelope(wire);
    expect(envelope).toMatchObject({ playerIds: [], autoSlot: true });
    expect(encodeClientEnvelope(envelope)).toBe(wire);
    for (const bad of [
      wire.replace('[]', '["P1"]'),
      wire.replace('true', 'false'),
      wire.replace(',"autoSlot":true', ''),
      '{"version":1,"kind":"ping","sequence":1,"autoSlot":true}',
    ]) {
      expect(() => decodeClientEnvelope(bad), bad).toThrow();
    }
  });
});

describe('automatic slot assignment', () => {
  it('gives the creator P1, guests the next free slot and refuses extras', () => {
    const room = harness();
    // A guest who is early must not become the host of a default room.
    expect(room.join('early')).toBe('no-room-yet');
    expect(room.session.hostConnectionId).toBeNull();
    expect(room.join('host', ROOM)).toBe('P1');
    expect(room.join('second-creator', ROOM)).toBe('room-config-refused');
    expect(room.join('guest')).toBe('P2');
    expect(room.join('extra')).toBe('room-full');
  });

  it('reuses a slot freed in the lobby', () => {
    const room = harness();
    expect(room.join('host', { ...ROOM, playerCount: 3 })).toBe('P1');
    expect(room.join('a')).toBe('P2');
    expect(room.join('b')).toBe('P3');
    room.session.disconnect('a');
    expect(room.join('c')).toBe('P2');
  });

  it('keeps one wave slot for the enemies', () => {
    const room = harness();
    expect(room.join('host', { ...ROOM, mode: 'wave', arena: 'station', playerCount: 3 })).toBe('P1');
    expect(room.join('a')).toBe('P2');
    expect(room.join('b')).toBe('room-full');
  });

  it('returns a dropped player to the held slot and nobody else into a running match', () => {
    const room = harness({ rejoinWindowMs: 30_000 });
    const mine = 'guest-browser-token-0001';
    room.join('host', ROOM);
    room.join('guest', undefined, undefined, mine);
    room.startMatch('host', 'guest');
    expect(room.session.phase).toBe('running');
    expect(room.join('stranger')).toBe('match-started');
    room.session.disconnect('guest');
    expect(room.join('other')).toBe('match-started');
    expect(room.join('returning', undefined, undefined, mine)).toBe('P2');
    expect(room.session.reservationCount).toBe(0);
    room.session.disconnect('returning');
    room.advance(30_001);
    expect(room.join('late')).toBe('match-started');
  });

  it('still enforces a configured room code', () => {
    const room = harness({ roomCode: 'ABCDE' });
    expect(room.join('none', ROOM)).toBe('room-code-required');
    expect(room.join('wrong', ROOM, 'ZZZZZ')).toBe('room-code-mismatch');
    expect(room.join('host', ROOM, 'ABCDE')).toBe('P1');
  });

  it('keeps the chosen arena and duration on a rematch', () => {
    const room = harness({ allowRematch: true });
    room.join('host', ROOM);
    room.join('guest');
    room.startMatch('host', 'guest');
    const first = room.session.snapshot().state;
    while (room.session.phase === 'running') room.session.stepOnce();
    room.send('host', { kind: 'rematch' });
    const second = room.session.snapshot().state;
    expect(room.session.phase).toBe('running');
    expect(first.arena).toBe('mesku');
    expect(second.arena).toBe('mesku');
    expect(second.remainingTicks).toBe(first.remainingTicks);
  });
});

describe('online client on a LAN host', () => {
  let server: MatchServerHandle | null = null;
  const controllers: OnlineMatchController[] = [];

  afterEach(async () => {
    for (const controller of controllers.splice(0)) controller.disconnect();
    await server?.close();
    server = null;
  });

  async function waitFor(label: string, check: () => boolean): Promise<void> {
    const startedAt = Date.now();
    while (!check()) {
      if (Date.now() - startedAt > 5000) throw new Error(`Timed out waiting for ${label}`);
      await new Promise(resolve => setTimeout(resolve, 5));
    }
  }

  it('takes its fighter back after the connection drops mid-match', async () => {
    server = await startMatchServer({ host: '127.0.0.1', port: 0, startMode: 'manual' });
    const url = server.url as string;
    let guestSocket: WebSocket | null = null;
    const host = new OnlineMatchController();
    const guest = new OnlineMatchController({
      // The real browser adapter, with a handle for cutting the line.
      socketFactory: (target, handlers) => {
        const socket = new WebSocket(target);
        guestSocket = socket;
        socket.onopen = () => handlers.onOpen();
        socket.onmessage = event => handlers.onMessage(String(event.data));
        socket.onclose = () => handlers.onClose();
        socket.onerror = () => handlers.onError();
        return { send: data => socket.send(data), close: (code, reason) => socket.close(code, reason) };
      },
    });
    controllers.push(host, guest);
    host.connect({ url, roomConfig: ROOM });
    await waitFor('host join', () => host.connectionState === 'joined');
    guest.connect({ url });
    await waitFor('lobby', () => host.lobbyState.playerIds.length === 2 && guest.connectionState === 'joined');
    host.requestReady();
    guest.requestReady();
    await waitFor('ready', () => host.lobbyState.readyPlayerIds.length === 2);
    host.requestHostStart();
    await waitFor('running', () => guest.connectionState === 'running');

    (guestSocket as WebSocket | null)?.close();
    await waitFor('drop', () => guest.connectionState === 'closed' && server!.room.reservationCount === 1);
    guest.connect({ url });
    await waitFor('back in the match', () => guest.connectionState === 'running');
    expect(guest.playerId).toBe('P2');
    expect(server.room.reservationCount).toBe(0);
  });

  it.each(['lobby', 'results'] as const)(
    'connects to a new room after the host leaves from the %s without a new client',
    async phase => {
      server = await startMatchServer({
        host: '127.0.0.1', port: 0, startMode: 'manual', allowRematch: true, recycleClosedRoom: true,
      });
      const url = server.url as string;
      const host = new OnlineMatchController();
      const guest = new OnlineMatchController();
      controllers.push(host, guest);

      host.connect({ url, roomConfig: ROOM });
      await waitFor('host join', () => host.connectionState === 'joined');
      guest.connect({ url });
      await waitFor('guest join', () => guest.connectionState === 'joined');
      expect([host.playerId, guest.playerId]).toEqual(['P1', 'P2']);

      if (phase === 'results') {
        await waitFor('lobby', () => guest.lobbyState.playerIds.length === 2);
        host.requestReady();
        guest.requestReady();
        await waitFor('ready', () => host.lobbyState.readyPlayerIds.length === 2);
        host.requestHostStart();
        await waitFor('running', () => guest.connectionState === 'running');
        // Finish the match without waiting for the minute to pass.
        const room = server.room;
        while (room.phase === 'running') room.stepOnce();
        await waitFor('results', () => guest.connectionState === 'ended');
      }

      host.disconnect();
      await waitFor('handover', () => guest.lobbyState.hostPlayerId === 'P2');
      const oldRoom = server.room;
      guest.disconnect();
      await waitFor('recycled', () => server!.room !== oldRoom);

      host.connect({ url, roomConfig: ROOM });
      await waitFor('new room', () => host.connectionState === 'joined');
      guest.connect({ url });
      await waitFor('guest rejoin', () => guest.connectionState === 'joined');
      expect(guest.playerId).toBe('P2');
      await waitFor('fresh lobby', () => guest.lobbyState.playerIds.length === 2);
      expect(guest.lobbyState.readyPlayerIds).toEqual([]);
    },
  );
});
