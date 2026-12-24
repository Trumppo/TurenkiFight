import { describe, expect, it } from 'vitest';
import { createState, KNOCKDOWN_TICKS } from '../simulation/step';
import type { Fighter } from '../simulation/types';
import { contrastRatio, FIGHTER_MARKER_OUTLINE, TEAM_MARKS } from './fighterMarker';
import { TEAM_RING_DEPTH, teamRingState } from './teamMarker';

const fighter = (extra: Partial<Fighter> = {}): Fighter => ({
  ...createState({ ids: ['P1', 'P2'], phase: 'fighting' }).fighters[0]!, ...extra,
});

describe('team field marks', () => {
  it('draws nothing in free-for-all modes', () => {
    for (const mode of ['score-brawl', 'last-man-standing', 'deathmatch'] as const) {
      const state = createState({ ids: ['P1', 'P2'], phase: 'fighting', mode });
      expect(state.fighters.map(teamRingState)).toEqual([undefined, undefined]);
    }
  });

  it('marks both sides of a wave match', () => {
    const state = createState({
      ids: ['P1', 'P2'], phase: 'fighting', mode: 'wave', teams: { P1: 'players', P2: 'enemies' },
    });
    expect(state.fighters.map(teamRingState)).toEqual([
      { team: 'players', lying: false, grounded: true },
      { team: 'enemies', lying: false, grounded: true },
    ]);
  });

  it('keeps a wider mark under knocked down and knocked out fighters', () => {
    for (const extra of [
      { downTicks: KNOCKDOWN_TICKS - 20 }, { koTimer: 30 }, { eliminated: true }, { thrownBy: 'P2' as const },
    ]) {
      expect(teamRingState(fighter({ team: 'enemies', ...extra }))).toEqual({ team: 'enemies', lying: true, grounded: true });
    }
  });

  it('gives a carried body no floor spot of its own', () => {
    expect(teamRingState(fighter({ team: 'players', carriedBy: 'P2' }))?.grounded).toBe(false);
  });

  it('separates the sides by letter and shape as well as colour', () => {
    const { players, enemies } = TEAM_MARKS;
    expect(players.letter).not.toBe(enemies.letter);
    expect(players.shape).not.toBe(enemies.shape);
    expect(players.colour).not.toBe(enemies.colour);
    for (const { colour } of [players, enemies]) {
      // Ink text on the plate, and the colour against the ink edge of the ring.
      expect(contrastRatio(colour, FIGHTER_MARKER_OUTLINE)).toBeGreaterThanOrEqual(4.5);
    }
    // Above the floor overlays, below the backmost fighter (ARENA_BOUNDS.minY).
    expect(TEAM_RING_DEPTH).toBeGreaterThan(123);
    expect(TEAM_RING_DEPTH).toBeLessThan(124);
  });
});
