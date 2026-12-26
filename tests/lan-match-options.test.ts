import { describe, expect, it } from 'vitest';
import { botInput } from '../src/game/input/botPolicy';
import { decodeWsServerMessage, encodeWsServerMessage, type WsServerMessage } from '../src/game/networking/wsMessages';
import {
  decodeClientEnvelope,
  encodeClientEnvelope,
  type ClientSessionEnvelope,
  type RoomConfiguration,
} from '../src/game/session/sessionEnvelope';
import { lookArchetypes, lookSpecials } from '../src/game/session/playerIdentity';
import { COUNTDOWN_TICKS, createState, step } from '../src/game/simulation/step';
import type { GameState } from '../src/game/simulation/types';
import { AuthoritativeWsSession, DEFAULT_WAVE_BOT_SEED } from '../server/ws/authoritativeWsSession';

/** The match options of an online room: the host chooses, everyone sees. */

const ROOM: RoomConfiguration = { mode: 'score-brawl', arena: 'station', playerCount: 4, durationMinutes: 1 };
const CHOSEN: RoomConfiguration = { ...ROOM, botCount: 2, botDifficulty: 'hard', items: false };

function harness() {
  const messages: Array<{ target: string | null; message: WsServerMessage }> = [];
  const session = new AuthoritativeWsSession({
    playerIds: ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8'],
    allowRematch: true,
    onOutgoing: (target, message) => messages.push({ target, message: decodeWsServerMessage(encodeWsServerMessage(message)) }),
  });
  const sequences = new Map<string, number>();
  const send = (id: string, envelope: Record<string, unknown>) => {
    const sequence = (sequences.get(id) ?? 0) + 1;
    sequences.set(id, sequence);
    return session.handleMessage(id, encodeClientEnvelope(
      { version: 1, sequence, ...envelope } as unknown as ClientSessionEnvelope));
  };
  const join = (id: string, roomConfig?: RoomConfiguration) => {
    session.addConnection(id);
    send(id, { kind: 'join-request', playerIds: [], autoSlot: true, ...(roomConfig ? { roomConfig } : {}) });
  };
  const last = <K extends WsServerMessage['kind']>(kind: K) =>
    [...messages].reverse().find(({ message }) => message.kind === kind)?.message as
      Extract<WsServerMessage, { kind: K }> | undefined;
  const lobby = () => last('lobby-state')!;
  const error = (id: string) => [...messages].reverse()
    .map(m => m.target === id && m.message.kind === 'error' ? m.message.code : undefined).find(Boolean);
  const ready = (...ids: string[]) => { for (const id of ids) send(id, { kind: 'ready-request' }); };
  const start = (...ids: string[]) => { ready(...ids); send(ids[0] as string, { kind: 'start-request' }); };
  const state = (): GameState => session.snapshot().state;
  const finish = () => {
    (session as unknown as { state: GameState }).state.remainingTicks = 1;
    for (let tick = 0; tick < 600 && session.phase === 'running'; tick += 1) session.stepOnce();
    expect(session.phase).toBe('results');
  };
  const configure = (config: RoomConfiguration, id = 'host') => send(id, { kind: 'room-config-request', roomConfig: config });
  return { session, send, join, last, lobby, error, ready, start, state, finish, configure };
}

describe('match options on the wire', () => {
  const join = (config: string) => '{"version":1,"kind":"join-request","sequence":1,"playerIds":[],"autoSlot":true,' +
    `"roomConfig":{"mode":"score-brawl","arena":"station","playerCount":4,"durationMinutes":1${config}}}`;

  it('adds optional difficulty and items to the room configuration, omitted at their defaults', () => {
    for (const extra of ['', ',"botDifficulty":"easy"', ',"botCount":2,"botDifficulty":"hard","items":false', ',"items":false']) {
      expect(encodeClientEnvelope(decodeClientEnvelope(join(extra))), extra).toBe(join(extra));
    }
    for (const bad of [',"botDifficulty":"normal"', ',"botDifficulty":"brutal"', ',"botDifficulty":1',
      ',"items":true', ',"items":0', ',"items":"off"']) {
      expect(() => decodeClientEnvelope(join(bad)), bad).toThrow();
    }
  });

  it('adds them to the lobby state in the same form', () => {
    const lobby = {
      version: 1, kind: 'lobby-state', requiredPlayerIds: ['P1', 'P2'], playerIds: ['P1'], readyPlayerIds: [],
      hostPlayerId: 'P1', mode: 'score-brawl', arena: 'station', durationMinutes: 1,
    };
    const decode = (value: object) => decodeWsServerMessage(JSON.stringify(value));
    expect(decode(lobby)).toEqual(lobby);
    const chosen = { ...lobby, botDifficulty: 'easy', items: false };
    expect(decode(chosen)).toEqual(chosen);
    for (const bad of [{ botDifficulty: 'normal' }, { botDifficulty: 'x' }, { items: true }, { items: null }]) {
      expect(() => decode({ ...lobby, ...bad }), JSON.stringify(bad)).toThrow();
    }
  });
});

describe('match options in a room', () => {
  it('shows the creator\'s choices to everyone and starts the match with them', () => {
    const room = harness();
    room.join('host', CHOSEN);
    room.join('guest');
    expect(room.lobby()).toMatchObject({ durationMinutes: 1, botDifficulty: 'hard', items: false });
    room.start('host', 'guest');
    expect(room.session.phase).toBe('running');
    expect(room.state()).toMatchObject({ botDifficulty: 'hard', itemsOff: true, remainingTicks: 3600 });
    expect(room.state().objects).toBeUndefined();
  });

  it('drives the bots at the chosen level, identically to the pure simulation', () => {
    const room = harness();
    room.join('host', { ...ROOM, botCount: 3, botDifficulty: 'easy', items: false });
    room.start('host');
    const ids = ['P1', 'P2', 'P3', 'P4'];
    let expected = createState({
      ids, phase: 'countdown', durationMinutes: 1, botDifficulty: 'easy', items: false,
      archetypes: lookArchetypes(ids, id => id), specials: lookSpecials(ids, id => id),
    });
    for (let tick = 0; tick < COUNTDOWN_TICKS + 900; tick += 1) {
      expected = step(expected, ['P2', 'P3', 'P4'].map(id => botInput(expected, id, DEFAULT_WAVE_BOT_SEED)));
      room.session.stepOnce();
    }
    expect(room.state()).toEqual(expected);
    expect(room.state().objects).toBeUndefined();
  });

  it('lets only the host change them, and a change takes every READY back', () => {
    const room = harness();
    room.join('host', ROOM);
    room.join('guest');
    room.ready('host', 'guest');
    room.configure({ ...ROOM, items: false }, 'guest');
    expect(room.error('guest')).toBe('host-only');
    expect(room.lobby().items).toBeUndefined();

    for (const change of [
      { ...ROOM, items: false as const }, { ...ROOM, items: false as const, botDifficulty: 'easy' as const },
      { ...ROOM, botDifficulty: 'easy' as const }, { ...ROOM, botDifficulty: 'easy' as const, durationMinutes: 3 as const },
      ROOM,
    ]) {
      room.ready('host', 'guest');
      room.configure(change);
      expect(room.lobby().readyPlayerIds, JSON.stringify(change)).toEqual([]);
      expect(room.lobby().items).toBe(change.items);
      expect(room.lobby().botDifficulty).toBe(change.botDifficulty);
      expect(room.lobby().durationMinutes).toBe(change.durationMinutes);
    }
    // Asking for what is already chosen is no change.
    room.ready('host', 'guest');
    room.configure(ROOM);
    expect(room.lobby().readyPlayerIds).toEqual(['P1', 'P2']);
  });

  it('takes every human READY back when the number of bots changes', () => {
    const room = harness();
    room.join('host', ROOM);
    room.join('guest');
    room.ready('host', 'guest');
    room.send('host', { kind: 'bots-request', botCount: 2 });
    expect(room.lobby().readyPlayerIds).toEqual(['P3', 'P4']);
    room.ready('host', 'guest');
    room.send('host', { kind: 'bots-request', botCount: 2 });
    expect(room.lobby().readyPlayerIds).toEqual(['P1', 'P2', 'P3', 'P4']);
  });

  it('keeps them over a rematch and back in the lobby', () => {
    const room = harness();
    room.join('host', CHOSEN);
    room.join('guest');
    room.start('host', 'guest');
    room.finish();
    room.send('guest', { kind: 'rematch' });
    expect(room.state()).toMatchObject({ botDifficulty: 'hard', itemsOff: true, remainingTicks: 3600 });
    room.finish();
    room.send('host', { kind: 'lobby-request' });
    expect(room.lobby()).toMatchObject({ durationMinutes: 1, botDifficulty: 'hard', items: false, readyPlayerIds: ['P3', 'P4'] });
    room.start('host', 'guest');
    expect(room.state()).toMatchObject({ botDifficulty: 'hard', itemsOff: true });
  });

  it('gives a wave room the same options', () => {
    const room = harness();
    room.join('host', { ...ROOM, mode: 'wave', botDifficulty: 'easy', items: false });
    room.start('host');
    expect(room.state()).toMatchObject({ mode: 'wave', botDifficulty: 'easy', itemsOff: true });
  });
});
