/**
 * WAVE-DEPTH-N7: one player can still clear the three waves against bots. A few
 * seeds per setup; the matches are deterministic, so the counts do not drift.
 */
import { describe, expect, it } from 'vitest';
import { summarise, type SoloSetup } from './waveBalance';

const SEEDS = 10;
/** A normal bot plays P1; at least this many of `SEEDS` matches clear wave 3. */
const AT_LEAST = 6;

const setups: readonly (readonly [string, Omit<SoloSetup, 'seed'>])[] = [
  ['one minute, one enemy slot', { enemies: 1, minutes: 1 }],
  ['one minute, three enemy slots', { enemies: 3, minutes: 1 }],
  ['one minute, seven enemy slots, hard bots', { enemies: 7, minutes: 1, difficulty: 'hard' }],
  ['two minutes, three enemy slots, hard bots', { enemies: 3, minutes: 2, difficulty: 'hard' }],
  ['three minutes, seven enemy slots', { enemies: 7, minutes: 3 }],
  ['items off', { enemies: 3, items: false }],
  ['arena events off', { enemies: 3, hazards: false }],
  ['mesku', { enemies: 3, arena: 'mesku' }],
  ['kkauppa', { enemies: 3, arena: 'kkauppa' }],
  ['tyovaentalo', { enemies: 3, arena: 'tyovaentalo' }],
  ['koulu', { enemies: 3, arena: 'koulu' }],
];

describe('three waves stay winnable alone against bots', () => {
  it.each(setups)('%s', (_name, setup) => {
    const result = summarise(setup, SEEDS);
    expect(result.cleared, JSON.stringify(result)).toBeGreaterThanOrEqual(AT_LEAST);
  }, 60_000);
});
