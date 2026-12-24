import { describe, expect, it } from 'vitest';
import { botInput } from '../src/game/input/botPolicy';
import { ARCHETYPES, ARCHETYPE_IDS, type ArchetypeId } from '../src/game/simulation/archetypes';
import { MOVES, createState } from '../src/game/simulation/step';
import type { GameState, PlayerInput } from '../src/game/simulation/types';

/** A bot of the given type facing an idle opponent `gap` px ahead on its depth line. */
function facing(type: ArchetypeId, gap: number, tick: number): GameState {
  const state = createState({ ids: ['P1', 'P2'], phase: 'fighting', archetypes: { P1: type } });
  state.tick = tick;
  Object.assign(state.fighters[0]!, { x: 100, y: 160, facing: 1 });
  Object.assign(state.fighters[1]!, { x: 100 + gap, y: 160, facing: -1 });
  return state;
}

/** How often the bot presses a ground strike at this gap, over seeds and ticks. */
function strikes(type: ArchetypeId, gap: number, pick: (input: PlayerInput) => unknown = i => i.punch || i.kick): number {
  let count = 0;
  for (let seed = 0; seed < 12; seed++) {
    for (let tick = 0; tick < 600; tick += 7) if (pick(botInput(facing(type, gap, tick), 'P1', seed))) count++;
  }
  return count;
}

describe('bots know their own reach', () => {
  // Past `mistakeReach` a bot never strikes by accident, so the edge is exact.
  const MISTAKE_REACH = 12;

  it('strikes out to the reach of its type and no farther', () => {
    for (const type of ARCHETYPE_IDS) {
      const edge = MOVES.kick.reach + ARCHETYPES[type].reachPx + MISTAKE_REACH;
      expect(strikes(type, edge), type).toBeGreaterThan(0);
      expect(strikes(type, edge + 1), type).toBe(0);
    }
  });

  it('punches only inside its own punch reach', () => {
    for (const type of ARCHETYPE_IDS) {
      const edge = MOVES.punch.reach + ARCHETYPES[type].reachPx;
      expect(strikes(type, edge, input => input.punch && !input.jump && !input.kick), type).toBeGreaterThan(0);
      expect(strikes(type, edge + 1, input => input.punch && !input.jump && !input.kick), type).toBe(0);
    }
  });
});
