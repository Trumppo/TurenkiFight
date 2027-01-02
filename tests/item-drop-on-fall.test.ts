/** BS-1: a fighter who goes down lets go of the held item on that very tick. */
import { describe, expect, it } from 'vitest';
import { playStressMatch, type StressSetup } from '../benchmarks/stress/botStress';
import { ITEM_DROP_BLOCK_TICKS } from '../src/game/simulation/items';
import { createState, step } from '../src/game/simulation/step';
import type { Fighter, GameState, ModeId, Move, SimObject } from '../src/game/simulation/types';

/** P2 holds a racket at (x, y); P1 stands 20 px to the left. */
function holding(tick: number, victim: Partial<Fighter>, setup: { mode?: ModeId; arena?: 'kkauppa' } = {}): GameState {
  const state = createState({ ids: ['P1', 'P2'], phase: 'fighting', ...setup });
  state.tick = tick;
  const [attacker, target] = state.fighters as [Fighter, Fighter];
  Object.assign(target, { x: 200, y: 140 }, victim);
  Object.assign(attacker, { x: target.x - 20, y: target.y, facing: 1 });
  state.objects = [{ id: 'O1', kind: 'racket', x: target.x, y: target.y, z: 12, state: 'held', holder: 'P2', expiresAt: tick + 500 }];
  return state;
}

/** P1 in the first active tick of a strike. */
function strike(state: GameState, move: Move, attackFrames: number): GameState {
  Object.assign(state.fighters[0]!, { attackMove: move, attackFrames, hitTargets: [] });
  return state;
}

const dropped = (next: GameState): SimObject => {
  const object = next.objects![0]!;
  const holder = next.fighters[1]!;
  expect(object).toMatchObject({ state: 'ground', x: holder.x, y: holder.y, z: 0,
    blockedFor: 'P2', blockedUntil: next.tick + ITEM_DROP_BLOCK_TICKS });
  expect(object).not.toHaveProperty('holder');
  return object;
};

describe('a fighter who goes down drops the held item at once', () => {
  it.each([0, 3])('knocked down by a jump kick, hit stop %i', hitStopTicks => {
    const next = step({ ...strike(holding(100, {}), 'jumpkick', 25), hitStopTicks }, []);
    expect(next.fighters[1]!.downTicks).toBeGreaterThan(0);
    dropped(next);
  });

  it.each([0, 3])('knocked out by a punch, hit stop %i', hitStopTicks => {
    const next = step({ ...strike(holding(100, { health: 1 }), 'punch', 17), hitStopTicks }, []);
    expect(next.fighters[1]!.koTimer).toBeGreaterThan(0);
    dropped(next);
  });

  it('knocked out by the shrinking zone', () => {
    const next = step(holding(1085, { x: 20, health: 1 }, { mode: 'deathmatch' }), []);
    expect(next.fighters[1]!.koTimer).toBeGreaterThan(0);
    dropped(next);
  });

  it('knocked out by the arena event', () => {
    const next = step(holding(2579, { health: 1 }, { arena: 'kkauppa' }), []);
    expect(next.fighters[1]!.koTimer).toBeGreaterThan(0);
    dropped(next);
  });

  // Matches 356 (hit stop) and 5390 (arena event) of docs/BOT_STRESS_2027-01-01.md, pinned as setups:
  // the numbers mean other matches once an arena is added.
  const shared = { inputs: 'bot', fighters: 5, players: 0, items: true, events: false, difficulty: 'normal' } as const;
  it.each<[number, StressSetup]>([
    [356, { ...shared, index: 356, mode: 'score-brawl', arena: 'koulu', minutes: 3,
      looks: ['P1', 'P6', 'P2', 'P8', 'P5'], seed: 1998397377, startTick: 718208 }],
    [5390, { ...shared, index: 5390, mode: 'deathmatch', arena: 'kkauppa', minutes: 2,
      looks: ['P2', 'P7', 'P1', 'P8', 'P5'], seed: 290516319, startTick: 0 }],
  ])('stress match %i never shows a felled holder', (_, setup) => {
    const result = playStressMatch(setup);
    expect(result.finished).toBe(true);
    expect(result.findings).toEqual([]);
    expect(result.maxFelledHoldTicks).toBe(0);
  }, 120_000);
});
