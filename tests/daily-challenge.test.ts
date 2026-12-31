import { afterEach, describe, expect, it, vi } from 'vitest';
import { botInputs } from '../src/game/input/botPolicy';
import { decodeStateSnapshot, encodeStateSnapshot } from '../src/game/protocol/stateSnapshot';
import {
  DAILY_CHALLENGE_PLAYER, dailyChallenge, type DailyChallenge, type DailyChallengeVersion,
} from '../src/game/simulation/dailyChallenge';
import { MATCH_TICKS } from '../src/game/simulation/modes';
import { COUNTDOWN_TICKS, createState, step } from '../src/game/simulation/step';
import type { GameState } from '../src/game/simulation/types';

const MODES = ['score-brawl', 'last-man-standing', 'deathmatch', 'wave'];
const ARENAS = [undefined, 'mesku', 'kkauppa', 'tyovaentalo', 'koulu'];

/** Every day of one year, counted without the module under test. */
function datesOf(year: number): string[] {
  const dates: string[] = [];
  for (let time = Date.UTC(year, 0, 1); new Date(time).getUTCFullYear() === year; time += 86_400_000) {
    dates.push(new Date(time).toISOString().slice(0, 10));
  }
  return dates;
}

const challenges = [...datesOf(2027), ...datesOf(2028)].map(date => dailyChallenge(date, 1));
const composition = ({ setup }: DailyChallenge) => `${setup.mode} ${setup.arena ?? 'station'} ${setup.ids!.length - 1}`;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('date validation', () => {
  it.each([
    '0001-01-01', '2000-02-29', '2024-02-29', '2028-02-29', '2400-02-29', '2027-02-28',
    '2027-04-30', '2027-12-31', '9999-12-31',
  ])('accepts %s', date => {
    expect(dailyChallenge(date, 1).date).toBe(date);
  });

  it.each([
    '2027-02-29', '1900-02-29', '2100-02-29', '2028-02-30', '2027-04-31', '2027-06-31', '2027-09-31',
    '2027-11-31', '2027-01-32', '2027-01-00', '2027-00-10', '2027-13-01', '0000-01-01',
    '10000-01-01', '-001-01-01', '+2027-01-01', '2027-1-1', '27-01-01', '20270101', '2027/01/01',
    '01.01.2027', '2027-01-01T00:00:00Z', ' 2027-01-01', '2027-01-01 ', '2027-01-01\n', '２０２７-０１-０１', '', 'today',
  ])('rejects %j', date => {
    expect(() => dailyChallenge(date, 1)).toThrow('Invalid daily challenge date');
  });

  it('rejects values that are not strings, even ones that print as a date', () => {
    for (const date of [undefined, null, 20270101, new Date(0), ['2027-01-01'], { toString: () => '2027-01-01' }]) {
      expect(() => dailyChallenge(date as unknown as string, 1)).toThrow('Invalid daily challenge date');
    }
  });

  it('rejects versions that were never published', () => {
    for (const version of [0, 2, -1, 1.5, NaN, Infinity, '1', undefined, null, [1], '__proto__', 'toString']) {
      expect(() => dailyChallenge('2027-01-01', version as DailyChallengeVersion))
        .toThrow('Unsupported daily challenge version');
    }
  });
});

describe('determinism', () => {
  it('gives the same value for the same date and version', () => {
    for (const challenge of challenges) expect(dailyChallenge(challenge.date, 1)).toEqual(challenge);
    expect(new Set(challenges.map(challenge => challenge.id)).size).toBe(731);
    expect(new Set(challenges.map(challenge => challenge.seed)).size).toBe(731);
  });

  it('reads neither the clock, the time zone nor Math.random', () => {
    const expected = JSON.stringify(dailyChallenge('2028-02-29', 1));
    const forbidden = () => { throw new Error('forbidden'); };
    vi.spyOn(Math, 'random').mockImplementation(forbidden);
    vi.stubGlobal('Date', new Proxy(Date, { construct: forbidden, apply: forbidden, get: forbidden }));
    vi.stubGlobal('Intl', undefined);
    vi.stubGlobal('performance', undefined);
    vi.stubGlobal('crypto', undefined);
    expect(JSON.stringify(dailyChallenge('2028-02-29', 1))).toBe(expected);
  });

  // Literal values from an earlier run. A failure means a published version
  // changed: add a new version instead of updating these.
  it.each([
    ['0001-01-01', 1811318528, 'wave', undefined, 2],
    ['2026-12-31', 3522865860, 'score-brawl', 'tyovaentalo', 1],
    ['2027-01-01', 269775968, 'score-brawl', 'tyovaentalo', 2],
    ['2027-06-15', 1685025947, 'last-man-standing', 'koulu', 2],
    ['2028-02-29', 2449219057, 'wave', 'kkauppa', 2],
    ['9999-12-31', 1115559586, 'last-man-standing', 'tyovaentalo', 1],
  ])('keeps version 1 of %s', (date, seed, mode, arena, bots) => {
    const challenge = dailyChallenge(date, 1);
    expect(challenge).toMatchObject({ version: 1, date, id: `daily-v1-${date}`, seed });
    expect(challenge.setup.mode).toBe(mode);
    expect(challenge.setup.arena).toBe(arena);
    expect(challenge.botIds).toHaveLength(bots);
  });

  it('is frozen', () => {
    const challenge = dailyChallenge('2028-02-29', 1);
    for (const value of [challenge, challenge.botIds, challenge.setup, challenge.setup.ids, challenge.setup.teams]) {
      expect(Object.isFrozen(value)).toBe(true);
    }
  });
});

describe('two years of challenges', () => {
  it('use every supported mode, arena and bot count', () => {
    expect(new Set(challenges.map(challenge => challenge.setup.mode))).toEqual(new Set(MODES));
    expect(new Set(challenges.map(challenge => challenge.setup.arena))).toEqual(new Set(ARENAS));
    expect(new Set(challenges.map(composition)).size).toBe(3 * 5 * 3 + 5);
  });

  it('all create the match they describe', () => {
    for (const challenge of challenges) {
      const { setup, botIds, playerId, seed } = challenge;
      expect(Number.isInteger(seed) && seed >= 0 && seed <= 0xffffffff).toBe(true);
      expect(playerId).toBe(DAILY_CHALLENGE_PLAYER);
      expect(setup.ids).toEqual([playerId, ...botIds]);
      expect(botIds).not.toContain(playerId);
      expect(Object.keys(setup).filter(key => !['ids', 'mode', 'arena', 'teams'].includes(key))).toEqual([]);

      const state = createState(setup);
      expect(state.phase).toBe('countdown');
      expect(state.mode ?? 'score-brawl').toBe(setup.mode);
      expect(state.arena).toBe(setup.arena);
      expect(state.remainingTicks).toBe(MATCH_TICKS);
      expect(state.botDifficulty).toBeUndefined();
      expect(state.itemsOff).toBeUndefined();
      expect(state.hazards).toBeUndefined();
      expect(state.fighters.map(fighter => fighter.id)).toEqual(setup.ids);
      if (setup.mode === 'wave') {
        expect(botIds).toHaveLength(2);
        expect(state.fighters.map(fighter => fighter.team)).toEqual(['players', 'enemies', 'enemies']);
        // The first wave fields one of the two enemy slots.
        expect(state.wave).toEqual({ index: 0, countdownTicks: 0, remaining: 1 });
      } else {
        expect(botIds.length).toBeGreaterThanOrEqual(1);
        expect(botIds.length).toBeLessThanOrEqual(3);
        expect(setup.teams).toBeUndefined();
        expect(state.fighters.every(fighter => fighter.team === undefined)).toBe(true);
      }
    }
  });

  it('can be played by the bots in every composition', () => {
    const distinct = new Map(challenges.map(challenge => [composition(challenge), challenge]));
    for (const { setup, botIds, seed } of distinct.values()) {
      let state: GameState = createState(setup);
      let acted = false;
      for (let tick = 0; tick < COUNTDOWN_TICKS + 600 && state.phase !== 'results'; tick += 1) {
        const inputs = botInputs(state, botIds, seed);
        expect(inputs.map(input => input.playerId)).toEqual(botIds);
        acted ||= inputs.some(input => input.moveX !== 0 || input.moveY !== 0);
        state = step(state, inputs);
      }
      expect(acted).toBe(true);
      const wire = encodeStateSnapshot({ version: 1, state });
      expect(encodeStateSnapshot(decodeStateSnapshot(wire))).toBe(wire);
    }
  });
});
