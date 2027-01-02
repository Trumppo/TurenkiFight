import { describe, expect, it } from 'vitest';
import {
  CELLS, matchAggregate, merge, playStressMatch, stateViolations, stressSetup, stressState, type Aggregate,
} from '../benchmarks/stress/botStress';
import { step } from '../src/game/simulation/step';

/** A short cut of a match: enough ticks to leave the countdown and fight. */
const SHORT = { maxTicks: 600 } as const;

describe('bot stress harness', () => {
  it('builds the same match from the same number and covers every cell once', () => {
    expect(stressSetup(1234)).toEqual(stressSetup(1234));
    const cells = new Set(Array.from({ length: CELLS }, (_, index) => {
      const { mode, arena, fighters, items, events } = stressSetup(index);
      return [mode, arena, fighters, items, events].join();
    }));
    expect(cells.size).toBe(CELLS);
    for (let index = 0; index < 200; index++) {
      const setup = stressSetup(index);
      expect(setup.looks).toHaveLength(setup.fighters);
      expect(new Set(setup.looks).size).toBe(setup.fighters);
      if (setup.mode === 'wave') expect(setup.players >= 1 && setup.players < setup.fighters).toBe(true);
    }
  });

  it('plays a short match without findings and repeats its digest', () => {
    for (const inputs of ['bot', 'mash'] as const) {
      // Number 3 is a wave match.
      const first = playStressMatch(stressSetup(3, inputs), SHORT);
      expect(first.findings).toEqual([]);
      expect(first.fightingTicks).toBeGreaterThan(0);
      expect(playStressMatch(stressSetup(3, inputs), SHORT).digest).toBe(first.digest);
    }
  });

  it('plays a match to its end', () => {
    const result = playStressMatch({ ...stressSetup(1), minutes: 1 });
    expect(result.finished).toBe(true);
    expect(result.findings).toEqual([]);
  });

  it('reports a broken state', () => {
    const setup = stressSetup(0);
    let state = stressState(setup);
    const next = step(state, []);
    const broken = {
      ...next,
      fighters: next.fighters.map((fighter, i) => (i ? fighter : { ...fighter, x: -5, health: -1, hitstun: Number.NaN })),
    };
    const kinds = stateViolations(state, broken, setup.players).map(violation => violation.kind);
    expect(kinds).toEqual(expect.arrayContaining(['non-finite', 'fighter-out-of-bounds', 'health-range', 'timer-range']));
    state = next;
    expect(stateViolations(state, step(state, []), setup.players)).toEqual([]);
  });

  it('adds aggregates together, keeping maxima and a bounded example list', () => {
    const into: Aggregate = {};
    for (let index = 0; index < 12; index++) merge(into, { count: 1, maxTicks: index, examples: [{ index }] });
    expect(into.count).toBe(12);
    expect(into.maxTicks).toBe(11);
    expect(into.examples).toHaveLength(8);
    const total = matchAggregate(playStressMatch(stressSetup(3), SHORT)) as { totals: { bot: { matches: number; finished: number } } };
    expect(total.totals.bot).toMatchObject({ matches: 1, finished: 0 });
  });
});
