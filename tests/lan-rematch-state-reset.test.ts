import { describe, expect, it } from 'vitest';
import { decodeStateSnapshot, encodeStateSnapshot } from '../src/game/protocol/stateSnapshot';
import {
  encodeClientEnvelope,
  type ClientSessionEnvelope,
  type RoomConfiguration,
} from '../src/game/session/sessionEnvelope';
import { zonePresentation } from '../src/game/presentation/zonePresentation';
import { createState, step } from '../src/game/simulation/step';
import type { GameState } from '../src/game/simulation/types';
import { AuthoritativeWsSession } from '../server/ws/authoritativeWsSession';

/**
 * The server's tick keeps counting from match to match (inputs are addressed to
 * ticks). Nothing about a match may depend on how long the room has been open.
 */

type Room = ReturnType<typeof openRoom>;

function openRoom(config: RoomConfiguration) {
  const session = new AuthoritativeWsSession({ playerIds: ['P1', 'P2', 'P3', 'P4'], allowRematch: true });
  let sequence = 0;
  const send = (envelope: Record<string, unknown>) => session.handleMessage('host', encodeClientEnvelope(
    { version: 1, sequence: ++sequence, ...envelope } as unknown as ClientSessionEnvelope));
  session.addConnection('host');
  send({ kind: 'join-request', playerIds: [], autoSlot: true, roomConfig: config });
  const state = (): GameState => (session as unknown as { state: GameState }).state;
  const start = () => {
    send({ kind: 'ready-request' });
    send({ kind: 'start-request' });
    expect(session.phase).toBe('running');
  };
  /** Plays up to `ticks` ticks, then lets the clock run out. */
  const playAndEnd = (ticks: number) => {
    for (let tick = 0; tick < ticks && session.phase === 'running'; tick += 1) session.stepOnce();
    for (let tick = 0; tick < 600 && session.phase === 'running'; tick += 1) {
      state().remainingTicks = 1;
      session.stepOnce();
    }
    expect(session.phase).toBe('results');
  };
  const rematch = () => {
    send({ kind: 'rematch' });
    expect(session.phase).toBe('running');
  };
  const toLobby = () => {
    send({ kind: 'lobby-request' });
    expect(session.phase).not.toBe('results');
  };
  return { session, state, start, playAndEnd, rematch, toLobby };
}

/** The state with every tick counted from the start of its match. */
function relative(state: GameState, start: number): string {
  return JSON.stringify({
    ...state,
    startTick: undefined,
    tick: state.tick - start,
    events: state.events.map(event => ({ ...event, tick: event.tick - start })),
    // An item's timers are ticks of the same clock.
    objects: state.objects?.map(object => ({ ...object, spawnTick: object.spawnTick! - start,
      expiresAt: object.expiresAt === undefined ? undefined : object.expiresAt - start,
      blockedUntil: object.blockedUntil === undefined ? undefined : object.blockedUntil - start })),
  });
}

/** The whole running match, tick by tick. */
function record(room: Room): string[] {
  const start = room.state().tick;
  const states = [relative(room.state(), start)];
  while (room.session.phase === 'running') {
    room.session.stepOnce();
    states.push(relative(room.state(), start));
  }
  return states;
}

function expectSameMatch(later: string[], fresh: string[]): void {
  const first = fresh.findIndex((state, index) => state !== later[index]);
  if (first >= 0) {
    expect({ atTick: first, ...JSON.parse(later[first] ?? '{}') })
      .toEqual({ atTick: first, ...JSON.parse(fresh[first]!) });
  }
  expect(later.length).toBe(fresh.length);
}

/** One minute, three bots (wave: two allies and one enemy), so things happen. */
const room = (mode: RoomConfiguration['mode'], arena: RoomConfiguration['arena']): RoomConfiguration =>
  ({ mode, arena, playerCount: 4, durationMinutes: 1, botCount: mode === 'wave' ? 2 : 3 });

/** Not a multiple of any spawn, hazard or zone period. */
const LONG_MATCH = 1507;

const CASES = (['score-brawl', 'last-man-standing', 'deathmatch', 'wave'] as const)
  .flatMap(mode => (['station', 'mesku', 'kkauppa', 'tyovaentalo', 'koulu', 'sokeritehdas'] as const).map(arena => [mode, arena] as const));

describe('a later match starts from a clean slate', () => {
  it.each(CASES)('%s at %s after the room went back to its lobby', (mode, arena) => {
    const fresh = openRoom(room(mode, arena));
    // Bots are seeded by the match number, so the fresh match is counted as the
    // second one too; everything else about it is a first match.
    (fresh.session as unknown as { matchId: number }).matchId = 2;
    fresh.start();
    const later = openRoom(room(mode, arena));
    later.start();
    later.playAndEnd(LONG_MATCH);
    later.toLobby();
    later.start();
    expectSameMatch(record(later), record(fresh));
  }, 60_000);

  it.each(CASES)('%s at %s on a rematch, however long the match before it was', (mode, arena) => {
    const [short, long] = [1, LONG_MATCH].map(ticks => {
      const played = openRoom(room(mode, arena));
      played.start();
      played.playAndEnd(ticks);
      played.rematch();
      return record(played);
    });
    expectSameMatch(long!, short!);
  }, 60_000);

  it('opens a later deathmatch with the whole platform', () => {
    for (const next of ['rematch', 'lobby'] as const) {
      const played = openRoom(room('deathmatch', 'station'));
      played.start();
      // Long enough for the first match to have shrunk the platform.
      for (let tick = 0; tick < 3000; tick += 1) played.session.stepOnce();
      expect(zonePresentation(played.session.snapshot().state).stage).toBeGreaterThan(0);
      played.playAndEnd(0);
      if (next === 'rematch') played.rematch();
      else {
        played.toLobby();
        played.start();
      }
      // What an online client draws from the wire.
      const wire = decodeStateSnapshot(encodeStateSnapshot(played.session.snapshot())).state;
      expect(zonePresentation(wire)).toMatchObject({ stage: 0, ticksUntilShrink: 1080, dangerIds: [] });
    }
  });
});

describe('the start of a match on the wire', () => {
  it('leaves a match that starts at tick zero exactly as before', () => {
    const played = openRoom(room('deathmatch', 'station'));
    played.start();
    played.session.stepOnce();
    expect(encodeStateSnapshot(played.session.snapshot())).not.toContain('startTick');
    expect(createState({ startTick: 0 })).not.toHaveProperty('startTick');
  });

  it('carries a later start through stepping and the snapshot codec', () => {
    const state = step(createState({ startTick: 7000, mode: 'deathmatch' }), []);
    expect(state).toMatchObject({ tick: 7001, startTick: 7000 });
    const wire = encodeStateSnapshot({ version: 1, state });
    expect(decodeStateSnapshot(wire).state).toMatchObject({ tick: 7001, startTick: 7000 });
    expect(() => decodeStateSnapshot(wire.replace('"startTick":7000', '"startTick":7002'))).toThrow();
    expect(() => decodeStateSnapshot(wire.replace('"startTick":7000', '"startTick":-1'))).toThrow();
    expect(() => createState({ startTick: -1 })).toThrow();
  });
});
