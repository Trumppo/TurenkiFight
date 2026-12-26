import { describe, expect, it } from 'vitest';
import { botInput } from '../src/game/input/botPolicy';
import {
  decodeWsServerMessage,
  encodeWsServerMessage,
  type WsMatchResult,
  type WsServerMessage,
} from '../src/game/networking/wsMessages';
import {
  decodeClientEnvelope,
  encodeClientEnvelope,
  type ClientSessionEnvelope,
  type RoomConfiguration,
} from '../src/game/session/sessionEnvelope';
import { COUNTDOWN_TICKS, createState, step } from '../src/game/simulation/step';
import type { GameState } from '../src/game/simulation/types';
import { lookArchetypes, lookSpecials } from '../src/game/session/playerIdentity';
import {
  AuthoritativeWsSession,
  DEFAULT_WAVE_BOT_SEED,
  type WsSessionOptions,
} from '../server/ws/authoritativeWsSession';

/** Room bots: seats the authoritative server plays itself. */

const ROOM: RoomConfiguration = { mode: 'score-brawl', arena: 'station', playerCount: 4, durationMinutes: 1, botCount: 3 };
const SEATS = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8'];

type Lobby = Extract<WsServerMessage, { kind: 'lobby-state' }>;

function harness(options: WsSessionOptions = {}) {
  const messages: Array<{ target: string | null; message: WsServerMessage }> = [];
  let now = 0;
  const session = new AuthoritativeWsSession({
    playerIds: SEATS,
    allowRematch: true,
    rejoinWindowMs: 30_000,
    now: () => now,
    // Every message must survive the strict codec that clients use.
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
  const lobby = (): Lobby => last('lobby-state')!;
  const bots = (): readonly string[] => lobby().botPlayerIds ?? [];
  const start = (...ids: string[]) => {
    for (const id of ids) send(id, { kind: 'ready-request' });
    send(ids[0] as string, { kind: 'start-request' });
  };
  const state = (): GameState => session.snapshot().state;
  const finish = (): WsMatchResult => {
    (session as unknown as { state: GameState }).state.remainingTicks = 1;
    for (let tick = 0; tick < 600 && session.phase === 'running'; tick += 1) session.stepOnce();
    expect(session.phase).toBe('results');
    return last('match-end')!.result!;
  };
  return { session, messages, send, join, reply, last, lobby, bots, start, state, finish, advance: (ms: number) => { now += ms; } };
}

describe('bot fields on the wire', () => {
  it('adds an optional botCount to the room configuration, canonical and bounded', () => {
    const wire = '{"version":1,"kind":"join-request","sequence":1,"playerIds":[],"autoSlot":true,' +
      '"roomConfig":{"mode":"score-brawl","arena":"station","playerCount":4,"durationMinutes":1,"botCount":3}}';
    const envelope = decodeClientEnvelope(wire);
    expect(envelope).toMatchObject({ roomConfig: { botCount: 3 } });
    expect(encodeClientEnvelope(envelope)).toBe(wire);
    // No bots keeps the historical bytes; a room needs one seat for a human.
    for (const bad of ['0', '4', '-1', '1.5', '"2"']) {
      expect(() => decodeClientEnvelope(wire.replace('"botCount":3', `"botCount":${bad}`)), bad).toThrow();
    }
  });

  it('adds a host bots-request envelope', () => {
    const wire = '{"version":1,"kind":"bots-request","sequence":2,"botCount":0}';
    expect(encodeClientEnvelope(decodeClientEnvelope(wire))).toBe(wire);
    for (const bad of ['8', '-1', 'null']) {
      expect(() => decodeClientEnvelope(wire.replace(':0}', `:${bad}}`)), bad).toThrow();
    }
    expect(() => decodeClientEnvelope(wire.replace(',"botCount":0', ''))).toThrow();
  });

  it('rejects bot lists that are not seated and ready players', () => {
    const lobby = {
      version: 1, kind: 'lobby-state', requiredPlayerIds: ['P1', 'P2'], playerIds: ['P1', 'P2'],
      readyPlayerIds: ['P2'], botPlayerIds: ['P2'], hostPlayerId: 'P1', mode: 'score-brawl', arena: 'station', durationMinutes: 1,
    };
    const decode = (value: object) => decodeWsServerMessage(JSON.stringify(value));
    expect(decode(lobby)).toEqual(lobby);
    for (const bad of [
      { ...lobby, botPlayerIds: [] },
      { ...lobby, botPlayerIds: ['P3'] },
      { ...lobby, botPlayerIds: ['P1'] },
      { ...lobby, readyPlayerIds: [] },
    ]) {
      expect(() => decode(bad), JSON.stringify(bad)).toThrow();
    }
    const end = {
      version: 1, kind: 'match-end', tick: 5,
      result: { reason: 'time', winner: null, ranking: [{ id: 'P1', rank: 1, metric: 0 }], botPlayerIds: ['P1'] },
    };
    expect(decode(end)).toEqual(end);
    expect(() => decode({ ...end, result: { ...end.result, botPlayerIds: ['P2'] } })).toThrow();
  });
});

describe('bots in the lobby', () => {
  it('lets one human and bots start, with bots marked, ready and on the highest seats', () => {
    const room = harness();
    expect(room.join('host', ROOM)).toBe('P1');
    expect(room.lobby().playerIds).toEqual(['P1', 'P2', 'P3', 'P4']);
    expect(room.bots()).toEqual(['P2', 'P3', 'P4']);
    expect(room.lobby().readyPlayerIds).toEqual(['P2', 'P3', 'P4']);
    expect(room.session.phase).toBe('starting');
    room.send('host', { kind: 'start-request' });
    expect(room.reply('host')).toBe('not-all-ready');
    room.start('host');
    expect(room.session.phase).toBe('running');
    expect(room.state().fighters.map(f => f.id)).toEqual(['P1', 'P2', 'P3', 'P4']);
  });

  it('gives guests non-bot seats first, then replaces a bot, and brings the bot back', () => {
    const room = harness();
    room.join('host', { ...ROOM, botCount: 1 });
    expect(room.bots()).toEqual(['P4']);
    expect(room.join('a')).toBe('P2');
    expect(room.bots()).toEqual(['P4']);
    expect(room.join('b')).toBe('P3');
    expect(room.join('c')).toBe('P4');
    expect(room.bots()).toEqual([]);
    expect(room.join('d')).toBe('room-full');
    room.session.disconnect('c');
    expect(room.bots()).toEqual(['P4']);
    expect(room.session.phase).toBe('starting');
  });

  it('lets only the host change the number of bots, within the free seats', () => {
    const room = harness();
    room.join('host', { ...ROOM, botCount: 0 });
    room.join('guest');
    expect(room.lobby().botPlayerIds).toBeUndefined();
    room.send('guest', { kind: 'bots-request', botCount: 1 });
    expect(room.reply('guest')).toBe('host-only');
    room.send('host', { kind: 'bots-request', botCount: 3 });
    expect(room.reply('host')).toBe('invalid-bot-count');
    room.send('host', { kind: 'bots-request', botCount: 2 });
    expect(room.bots()).toEqual(['P3', 'P4']);
    expect(room.session.phase).toBe('starting');
    room.send('host', { kind: 'bots-request', botCount: 1 });
    expect(room.bots()).toEqual(['P4']);
    expect(room.session.phase).toBe('lobby');
    room.send('host', { kind: 'bots-request', botCount: 2 });
    room.start('host', 'guest');
    expect(room.session.phase).toBe('running');
    room.send('host', { kind: 'bots-request', botCount: 0 });
    expect(room.reply('host')).toBe('not-in-lobby');
  });

  it('refuses a room with no seat left for its creator or, in wave, for an enemy', () => {
    const room = harness();
    expect(room.join('host', { ...ROOM, mode: 'wave', botCount: 3 })).toBe('room-config-refused');
  });
});

describe('bots in a match', () => {
  it('drives bot seats with the deterministic bot policy and replays identically', () => {
    const room = harness();
    room.join('host', { ...ROOM, botCount: 3 });
    room.start('host');
    const ids = ['P1', 'P2', 'P3', 'P4'];
    let expected = createState({
      ids, phase: 'countdown', mode: 'score-brawl', durationMinutes: 1,
      archetypes: lookArchetypes(ids, id => id), specials: lookSpecials(ids, id => id),
    });
    for (let tick = 0; tick < COUNTDOWN_TICKS + 600; tick += 1) {
      expected = step(expected, ['P2', 'P3', 'P4'].map(id => botInput(expected, id, DEFAULT_WAVE_BOT_SEED)));
      room.session.stepOnce();
    }
    expect(room.state()).toEqual(expected);
    expect(room.state().fighters.some(f => f.health < 100 || f.score !== 0)).toBe(true);
  });

  it('accepts no client input for a bot seat', () => {
    const room = harness();
    room.join('host', ROOM);
    room.start('host');
    room.send('host', {
      kind: 'input', targetTick: 1,
      frame: { version: 1, tick: 1, inputs: [{ playerId: 'P2', moveX: 1, moveY: 0, jump: false, punch: false, kick: false, jumpkick: false }] },
    });
    expect(room.reply('host')).toBe('unauthorized-player');
  });

  it('keeps a dropped player\'s seat for them, never a bot', () => {
    const room = harness();
    const token = 'guest-browser-token-0001';
    room.join('host', { ...ROOM, botCount: 2 });
    room.join('guest', undefined, token);
    room.start('host', 'guest');
    room.session.disconnect('guest');
    expect(room.bots()).toEqual(['P3', 'P4']);
    expect(room.join('returning', undefined, token)).toBe('P2');
    expect(room.bots()).toEqual(['P3', 'P4']);
  });

  it('marks bots in the result and keeps them over a rematch', () => {
    const room = harness();
    room.join('host', { ...ROOM, botCount: 2 });
    room.join('guest');
    room.start('host', 'guest');
    expect(room.finish().botPlayerIds).toEqual(['P3', 'P4']);
    room.send('guest', { kind: 'rematch' });
    expect(room.session.phase).toBe('running');
    expect(room.bots()).toEqual(['P3', 'P4']);
    expect(room.state().fighters.map(f => f.id)).toEqual(['P1', 'P2', 'P3', 'P4']);
    expect(room.finish().botPlayerIds).toEqual(['P3', 'P4']);
  });

  it('lets the host rematch alone with the bots, not over a held seat', () => {
    const room = harness();
    const token = 'guest-browser-token-0001';
    room.join('host', { ...ROOM, botCount: 2 });
    room.join('guest', undefined, token);
    room.start('host', 'guest');
    room.session.disconnect('guest');
    room.finish();
    expect(room.session.reservationCount).toBe(1);
    room.send('host', { kind: 'rematch' });
    expect(room.session.phase).toBe('running');
    // The held seat gets no fighter and no bot.
    expect(room.state().fighters.map(f => f.id)).toEqual(['P1', 'P3', 'P4']);
    expect(room.bots()).toEqual(['P3', 'P4']);
  });

  it('gives a newcomer on the results screen a bot seat when no other is free', () => {
    const room = harness();
    room.join('host', ROOM);
    room.start('host');
    room.finish();
    expect(room.join('late')).toBe('P2');
    expect(room.bots()).toEqual(['P3', 'P4']);
    // The joiner is shown the finished match, in which their seat was a bot.
    expect(room.last('match-end')!.result!.botPlayerIds).toEqual(['P2', 'P3', 'P4']);
    room.send('host', { kind: 'rematch' });
    expect(room.session.phase).toBe('running');
    expect(room.bots()).toEqual(['P3', 'P4']);
  });

  it('plays wave with room bots as allies and keeps a seat for the enemies', () => {
    const room = harness();
    room.join('host', { ...ROOM, mode: 'wave', botCount: 2 });
    expect(room.bots()).toEqual(['P3', 'P4']);
    expect(room.join('guest')).toBe('P2');
    // One seat must stay an enemy, so the guest displaced a bot.
    expect(room.bots()).toEqual(['P4']);
    room.start('host', 'guest');
    const teams = Object.fromEntries(room.state().fighters.map(f => [f.id, f.team]));
    expect(teams).toEqual({ P1: 'players', P2: 'players', P3: 'enemies', P4: 'players' });
    const before = room.state().fighters.find(f => f.id === 'P4')!;
    for (let tick = 0; tick < COUNTDOWN_TICKS + 120; tick += 1) room.session.stepOnce();
    const after = room.state().fighters.find(f => f.id === 'P4')!;
    expect([after.x, after.y]).not.toEqual([before.x, before.y]);
    room.finish();
    room.send('guest', { kind: 'rematch' });
    expect(room.session.phase).toBe('running');
    expect(room.bots()).toEqual(['P4']);
  });
});
