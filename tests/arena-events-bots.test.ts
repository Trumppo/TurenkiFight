/**
 * ARENA-EVENTS-N4: events do not make the bots worse. The older comparisons in
 * bot-lively and match-options keep the conditions their numbers were measured
 * in; these play with events on, over enough matches to tell a real weakening
 * from the noise of one set of seeds. See "Bots" in docs/ARENA_EVENTS.md.
 */
import { describe, expect, it } from 'vitest';
import { botInput } from '../src/game/input/botPolicy';
import { ARENA_RULE_IDS } from '../src/game/simulation/arenas';
import { createState, step } from '../src/game/simulation/step';
import type { GameState } from '../src/game/simulation/types';
import { comparisonSetups, measureBots } from './botMetrics';

/** Lets the test runner's worker answer between long synchronous matches. */
const yieldTurn = () => new Promise<void>(resolve => setTimeout(resolve, 0));

describe('bot strength with arena events on', () => {
  it('picks up as many items as without them', async () => {
    const pickups = { on: 0, off: 0 };
    for (let block = 0; block < 4; block++) {
      for (const setup of comparisonSetups()) {
        await yieldTurn();
        const match = { ...setup, seed: setup.seed + 1000 * block };
        pickups.on += measureBots([{ ...match, hazards: true }]).itemPickups;
        pickups.off += measureBots([{ ...match, hazards: false }]).itemPickups;
      }
    }
    expect(pickups.off).toBeGreaterThan(1000);
    expect(pickups.on).toBeGreaterThanOrEqual(pickups.off * 0.97);
  }, 180_000);

  it('keeps the hard bot as far ahead of the normal one', async () => {
    let hard = 0, normal = 0;
    for (const arena of ARENA_RULE_IDS) {
      for (let seed = 1; seed <= 48; seed++) {
        await yieldTurn();
        for (const hardId of ['P1', 'P2']) {
          let state: GameState = createState({
            ids: ['P1', 'P2'], phase: 'countdown', durationMinutes: 1, ...(arena === 'station' ? {} : { arena }),
          });
          while (state.phase !== 'results') {
            const current = state;
            state = step(current, current.fighters.map(fighter => botInput(
              { ...current, botDifficulty: fighter.id === hardId ? 'hard' : undefined }, fighter.id, seed * 7919)));
          }
          for (const fighter of state.fighters) {
            if (fighter.id === hardId) hard += fighter.score;
            else normal += fighter.score;
          }
        }
      }
    }
    // The bound match-options sets for the same pair.
    expect(hard).toBeGreaterThan(normal * 1.15);
  }, 180_000);
});
