import { describe, expect, it } from 'vitest';
import { botInput, matchBotSeed } from '../src/game/input/botPolicy';
import {
  encodeClientEnvelope,
  type ClientSessionEnvelope,
  type RoomConfiguration,
} from '../src/game/session/sessionEnvelope';
import { COUNTDOWN_TICKS, createState, step } from '../src/game/simulation/step';
import type { GameState } from '../src/game/simulation/types';
import { lookArchetypes, lookSpecials } from '../src/game/session/playerIdentity';
import { AuthoritativeWsSession, DEFAULT_WAVE_BOT_SEED } from '../server/ws/authoritativeWsSession';

/**
 * A room's first match opens like its rematches, and bots play each match of a
 * room differently while the same history still gives the same matches.
 */

const MODES = ['score-brawl', 'last-man-standing', 'deathmatch', 'wave'] as const;

/** One idle human; every other seat is played by the server. */
const config = (mode: RoomConfiguration['mode']): RoomConfiguration =>
  ({ mode, arena: 'station', playerCount: 4, durationMinutes: 1, botCount: mode === 'wave' ? 2 : 3 });

function openRoom(mode: RoomConfiguration['mode']) {
  const session = new AuthoritativeWsSession({ playerIds: ['P1', 'P2', 'P3', 'P4'], allowRematch: true });
  let sequence = 0;
  const send = (envelope: Record<string, unknown>) => session.handleMessage('host', encodeClientEnvelope(
    { version: 1, sequence: ++sequence, ...envelope } as unknown as ClientSessionEnvelope));
  session.addConnection('host');
  send({ kind: 'join-request', playerIds: [], autoSlot: true, roomConfig: config(mode) });
  const state = (): GameState => (session as unknown as { state: GameState }).state;
  const start = () => {
    send({ kind: 'ready-request' });
    send({ kind: 'start-request' });
    expect(session.phase).toBe('running');
  };
  const rematch = () => {
    send({ kind: 'rematch' });
    expect(session.phase).toBe('running');
  };
  const toLobby = () => send({ kind: 'lobby-request' });
  return { session, state, start, rematch, toLobby };
}

/** The state with every tick counted from the start of its match. */
function relative(state: GameState, start: number): GameState {
  const { startTick: _, ...rest } = state;
  return {
    ...rest,
    tick: state.tick - start,
    events: state.events.map(event => ({ ...event, tick: event.tick - start })),
    ...(state.objects
      ? { objects: state.objects.map(object => ({ ...object, spawnTick: object.spawnTick! - start })) }
      : {}),
  };
}

/** The whole running match, tick by tick. */
function record(room: ReturnType<typeof openRoom>): string[] {
  const start = room.state().tick;
  const states = [JSON.stringify(relative(room.state(), start))];
  while (room.session.phase === 'running') {
    room.session.stepOnce();
    states.push(JSON.stringify(relative(room.state(), start)));
  }
  return states;
}

/** A first match, a rematch and a match after the lobby, each played to its end. */
function evening(mode: RoomConfiguration['mode']): string[][] {
  const room = openRoom(mode);
  room.start();
  const first = record(room);
  room.rematch();
  const second = record(room);
  room.toLobby();
  room.start();
  return [first, second, record(room)];
}

describe('the first match of a room', () => {
  it.each(MODES)('%s counts down like a rematch before anyone can move', mode => {
    const room = openRoom(mode);
    room.start();
    const opening = room.state();
    expect(opening).toMatchObject({ tick: 0, phase: 'countdown', countdownTicks: COUNTDOWN_TICKS, remainingTicks: 3600 });
    expect(opening).not.toHaveProperty('startTick');
    const places = opening.fighters.map(fighter => [fighter.x, fighter.y]);
    for (let tick = 0; tick < COUNTDOWN_TICKS - 1; tick += 1) room.session.stepOnce();
    expect(room.state()).toMatchObject({ phase: 'countdown', remainingTicks: 3600 });
    expect(room.state().fighters.map(fighter => [fighter.x, fighter.y])).toEqual(places);
    room.session.stepOnce();
    expect(room.state().phase).toBe('fighting');
    expect(room.state().events).toContainEqual({ tick: COUNTDOWN_TICKS, type: 'MatchStarted' });
  });

  it.each(MODES)('%s keeps the historical bot seed', mode => {
    const room = openRoom(mode);
    room.start();
    const teams = Object.fromEntries(room.state().fighters.flatMap(fighter =>
      fighter.team ? [[fighter.id, fighter.team]] : []));
    let reference = createState({
      ids: ['P1', 'P2', 'P3', 'P4'], phase: 'countdown', mode, durationMinutes: 1,
      // Nobody chose a costume: every slot plays the type of its own.
      archetypes: lookArchetypes(['P1', 'P2', 'P3', 'P4'], id => id),
      specials: lookSpecials(['P1', 'P2', 'P3', 'P4'], id => id),
      ...(mode === 'wave' ? { teams } : {}),
    });
    const played = record(room);
    for (let tick = 1; tick < played.length; tick += 1) {
      reference = step(reference, ['P2', 'P3', 'P4'].map(id => botInput(reference, id, DEFAULT_WAVE_BOT_SEED)));
      if (played[tick] !== JSON.stringify(relative(reference, 0))) {
        expect({ atTick: tick, ...JSON.parse(played[tick]!) }).toEqual({ atTick: tick, ...relative(reference, 0) });
      }
    }
  }, 30_000);
});

describe('bots from match to match', () => {
  it('derives one seed per match number, keeping the first', () => {
    expect(matchBotSeed(DEFAULT_WAVE_BOT_SEED, 1)).toBe(DEFAULT_WAVE_BOT_SEED);
    const seeds = Array.from({ length: 200 }, (_, index) => matchBotSeed(DEFAULT_WAVE_BOT_SEED, index + 1));
    expect(new Set(seeds).size).toBe(seeds.length);
    for (const seed of seeds) expect(Number.isSafeInteger(seed) && seed >= 0).toBe(true);
  });

  it.each(MODES)('%s: every match of a room plays differently, and the same room history repeats', mode => {
    const [first, second, third] = evening(mode);
    expect(second).not.toEqual(first);
    expect(third).not.toEqual(first);
    expect(third).not.toEqual(second);
    expect(evening(mode)).toEqual([first, second, third]);
  }, 60_000);
});
