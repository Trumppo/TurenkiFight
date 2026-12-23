import { describe, expect, it } from 'vitest';
import { decodeWsServerMessage, encodeWsServerMessage, type WsServerMessage } from '../src/game/networking/wsMessages';
import {
  decodeClientEnvelope,
  encodeClientEnvelope,
  type ClientSessionEnvelope,
  type RoomConfiguration,
} from '../src/game/session/sessionEnvelope';
import { COUNTDOWN_TICKS } from '../src/game/simulation/step';
import type { GameState } from '../src/game/simulation/types';
import { AuthoritativeWsSession, type WsSessionOptions } from '../server/ws/authoritativeWsSession';

/** After a match the host can take the whole room back to the lobby. */

const ROOM: RoomConfiguration = { mode: 'score-brawl', arena: 'station', playerCount: 2, durationMinutes: 1 };

function harness(options: WsSessionOptions = {}) {
  const messages: Array<{ target: string | null; message: WsServerMessage }> = [];
  let now = 0;
  const session = new AuthoritativeWsSession({
    playerIds: ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8'],
    allowRematch: true,
    rejoinWindowMs: 30_000,
    now: () => now,
    onOutgoing: (target, message) => messages.push({ target, message: decodeWsServerMessage(encodeWsServerMessage(message)) }),
    ...options,
  });
  const sequences = new Map<string, number>();
  const send = (id: string, envelope: Record<string, unknown>) => {
    const sequence = (sequences.get(id) ?? 0) + 1;
    sequences.set(id, sequence);
    return session.handleMessage(id, encodeClientEnvelope(
      { version: 1, sequence, ...envelope } as unknown as ClientSessionEnvelope));
  };
  const reply = (id: string): string => {
    for (const { target, message } of [...messages].reverse()) {
      if (target !== id) continue;
      if (message.kind === 'join-result') return message.playerIds.join();
      if (message.kind === 'error') return message.code;
    }
    throw new Error(`No reply for ${id}`);
  };
  const join = (id: string, roomConfig?: RoomConfiguration, rejoinToken?: string): string => {
    session.addConnection(id);
    send(id, {
      kind: 'join-request', playerIds: [], autoSlot: true,
      ...(roomConfig === undefined ? {} : { roomConfig }),
      ...(rejoinToken === undefined ? {} : { rejoinToken }),
    });
    return reply(id);
  };
  const last = <K extends WsServerMessage['kind']>(kind: K) =>
    [...messages].reverse().find(({ message }) => message.kind === kind)?.message as
      Extract<WsServerMessage, { kind: K }> | undefined;
  const lobby = () => last('lobby-state')!;
  const start = (...ids: string[]) => {
    for (const id of ids) send(id, { kind: 'ready-request' });
    send(ids[0] as string, { kind: 'start-request' });
  };
  const state = (): GameState => session.snapshot().state;
  const finish = () => {
    (session as unknown as { state: GameState }).state.remainingTicks = 1;
    for (let tick = 0; tick < 600 && session.phase === 'running'; tick += 1) session.stepOnce();
    expect(session.phase).toBe('results');
  };
  const toLobby = (id = 'host') => send(id, { kind: 'lobby-request' });
  const configure = (config: RoomConfiguration, id = 'host') => send(id, { kind: 'room-config-request', roomConfig: config });
  /** A room of two that has played one match. */
  const played = () => {
    join('host', ROOM);
    join('guest', undefined, 'guest-browser-token-0001');
    send('guest', { kind: 'identity-request', playerId: 'P2', name: 'Liisa', look: 'P7' });
    start('host', 'guest');
    finish();
  };
  return { session, messages, send, join, reply, last, lobby, start, state, finish, toLobby, configure, played,
    advance: (ms: number) => { now += ms; } };
}

describe('lobby messages on the wire', () => {
  it('has canonical forms for the two host requests and the server notice', () => {
    for (const wire of [
      '{"version":1,"kind":"lobby-request","sequence":3}',
      '{"version":1,"kind":"room-config-request","sequence":4,"roomConfig":{"mode":"wave","arena":"mesku","playerCount":6,"durationMinutes":3,"botCount":2}}',
    ]) {
      expect(encodeClientEnvelope(decodeClientEnvelope(wire))).toBe(wire);
    }
    expect(() => decodeClientEnvelope('{"version":1,"kind":"room-config-request","sequence":4}')).toThrow();
    expect(() => decodeClientEnvelope('{"version":1,"kind":"lobby-request","sequence":3,"mode":"wave"}')).toThrow();
    const notice = '{"version":1,"kind":"lobby-return"}';
    expect(encodeWsServerMessage(decodeWsServerMessage(notice))).toBe(notice);
  });
});

describe('room durations', () => {
  it('sends snapshots for every duration the lobby offers', () => {
    for (const durationMinutes of [1, 2, 3] as const) {
      const room = harness();
      room.join('host', { ...ROOM, durationMinutes });
      room.join('guest');
      room.start('host', 'guest');
      for (let tick = 0; tick < COUNTDOWN_TICKS + 3; tick += 1) room.session.stepOnce();
      expect(room.last('snapshot')!.snapshot.state.remainingTicks).toBe(durationMinutes * 3600 - 3);
    }
  });
});

describe('back to the lobby', () => {
  it('returns the same room with its seats, names and fighters, nobody ready', () => {
    const room = harness();
    room.played();
    room.toLobby('guest');
    expect(room.reply('guest')).toBe('host-only');
    expect(room.session.phase).toBe('results');
    room.toLobby();
    expect(room.session.phase).toBe('starting');
    expect(room.last('lobby-return')).toBeDefined();
    expect(room.lobby()).toMatchObject({ playerIds: ['P1', 'P2'], readyPlayerIds: [], hostPlayerId: 'P1' });
    expect(room.last('identities')!.players).toEqual([{ playerId: 'P2', name: 'Liisa', look: 'P7' }]);
    room.send('host', { kind: 'start-request' });
    expect(room.reply('host')).toBe('not-all-ready');
  });

  it('is only for a finished match on a server that allows more of them', () => {
    const room = harness();
    room.join('host', ROOM);
    room.toLobby();
    expect(room.reply('host')).toBe('not-in-results');
    const once = harness({ allowRematch: false });
    once.played();
    once.toLobby();
    expect(once.reply('host')).toBe('rematch-disabled');
  });

  it('plays match after match, each with the chosen rules and a later tick', () => {
    const room = harness();
    room.played();
    const configs: RoomConfiguration[] = [
      { mode: 'deathmatch', arena: 'mesku', playerCount: 4, durationMinutes: 2, botCount: 2 },
      { mode: 'wave', arena: 'kkauppa', playerCount: 5, durationMinutes: 1, botCount: 1 },
      { mode: 'last-man-standing', arena: 'station', playerCount: 2, durationMinutes: 3 },
    ];
    for (const config of configs) {
      const endTick = room.state().tick;
      const matchId = room.session.matchIdValue;
      room.toLobby();
      room.configure(config);
      expect(room.lobby()).toMatchObject({ mode: config.mode, arena: config.arena, durationMinutes: config.durationMinutes });
      expect(room.lobby().requiredPlayerIds).toHaveLength(config.playerCount);
      expect(room.lobby().botPlayerIds ?? []).toHaveLength(config.botCount ?? 0);
      room.start('host', 'guest');
      expect(room.session.phase).toBe('running');
      expect(room.session.matchIdValue).toBe(matchId + 1);
      const startTick = room.last('match-start')!.startTick;
      expect(startTick).toBeGreaterThanOrEqual(endTick);
      expect(room.state().tick).toBe(startTick);
      expect(room.state().arena ?? 'station').toBe(config.arena);
      expect(room.state().remainingTicks).toBe(config.durationMinutes * 3600);
      room.send('guest', {
        kind: 'input', targetTick: startTick,
        frame: { version: 1, tick: startTick, inputs: [{ playerId: 'P2', moveX: -1, moveY: 0, jump: false, punch: false, kick: false, jumpkick: false }] },
      });
      expect(room.last('error')?.code).not.toBe('late-tick');
      for (let tick = 0; tick < COUNTDOWN_TICKS; tick += 1) room.session.stepOnce();
      room.send('guest', {
        kind: 'input', targetTick: startTick + COUNTDOWN_TICKS,
        frame: { version: 1, tick: startTick + COUNTDOWN_TICKS, inputs: [{ playerId: 'P2', moveX: -1, moveY: 0, jump: false, punch: false, kick: false, jumpkick: false }] },
      });
      const x = room.state().fighters.find(f => f.id === 'P2')!.x;
      room.session.stepOnce();
      expect(room.state().fighters.find(f => f.id === 'P2')!.x).toBeLessThan(x);
      room.finish();
    }
  });

  it('lets only the host change the room, only in the lobby, around the people in it', () => {
    const room = harness();
    room.join('host', ROOM);
    room.join('guest');
    room.configure({ ...ROOM, arena: 'mesku' }, 'guest');
    expect(room.reply('guest')).toBe('host-only');
    room.configure({ ...ROOM, playerCount: 4 });
    expect(room.lobby().requiredPlayerIds).toHaveLength(4);
    expect(room.session.phase).toBe('lobby');
    room.join('third');
    room.session.disconnect('guest');
    // P3 is taken, so the room cannot shrink below three seats.
    room.configure(ROOM);
    expect(room.reply('host')).toBe('invalid-room-config');
    room.configure({ ...ROOM, playerCount: 3, botCount: 2 });
    expect(room.reply('host')).toBe('invalid-room-config');
    room.configure({ ...ROOM, playerCount: 3, botCount: 1 });
    room.start('host', 'third');
    expect(room.session.phase).toBe('running');
    room.configure(ROOM);
    expect(room.reply('host')).toBe('not-in-lobby');
  });

  it('asks everyone to be ready again after a change', () => {
    const room = harness();
    room.join('host', ROOM);
    room.join('guest');
    room.send('guest', { kind: 'ready-request' });
    room.configure(ROOM);
    expect(room.lobby().readyPlayerIds).toEqual(['P2']);
    room.configure({ ...ROOM, arena: 'mesku' });
    expect(room.lobby().readyPlayerIds).toEqual([]);
  });

  it('keeps a dropped player\'s seat in the lobby until they return or it expires', () => {
    const room = harness();
    room.join('host', { ...ROOM, playerCount: 2 });
    room.join('guest', undefined, 'guest-browser-token-0001');
    room.start('host', 'guest');
    room.session.disconnect('guest');
    room.finish();
    room.toLobby();
    expect(room.session.phase).toBe('lobby');
    expect(room.lobby().playerIds).toEqual(['P1', 'P2']);
    room.configure({ ...ROOM, botCount: 1 });
    expect(room.reply('host')).toBe('invalid-room-config');
    expect(room.join('stranger')).toBe('room-full');
    expect(room.join('returning', undefined, 'guest-browser-token-0001')).toBe('P2');
    expect(room.session.reservationCount).toBe(0);
    expect(room.session.phase).toBe('starting');
    room.start('host', 'returning');
    expect(room.session.phase).toBe('running');
  });

  it('gives an expired lobby seat to the bots that were asked for', () => {
    const room = harness();
    room.join('host', { ...ROOM, playerCount: 3, botCount: 2 });
    room.join('guest');
    room.start('host', 'guest');
    room.session.disconnect('guest');
    room.finish();
    room.toLobby();
    expect(room.lobby().botPlayerIds).toEqual(['P3']);
    room.advance(30_001);
    room.session.expireReservations();
    expect(room.lobby().botPlayerIds).toEqual(['P2', 'P3']);
    expect(room.session.phase).toBe('starting');
  });
});
