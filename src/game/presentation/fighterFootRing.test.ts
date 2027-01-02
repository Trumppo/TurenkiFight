import { describe, expect, it } from 'vitest';
import { createState, KNOCKDOWN_TICKS } from '../simulation/step';
import type { Fighter } from '../simulation/types';
import { FOOT_RING_DEPTH } from './fighterFootRing';
import { fighterLyingOnFloor, TEAM_RING_DEPTH } from './teamMarker';

const fighter = (extra: Partial<Fighter> = {}): Fighter => ({
  ...createState({ ids: ['P1', 'P2'], phase: 'fighting' }).fighters[0]!, ...extra,
});

describe('foot rings', () => {
  it('sit on the floor layer, above the overlays and below every fighter', () => {
    expect(FOOT_RING_DEPTH).toBeGreaterThan(123);
    expect(FOOT_RING_DEPTH).toBeLessThan(124);
    expect(FOOT_RING_DEPTH).not.toBe(TEAM_RING_DEPTH);
  });

  it('counts knocked out, knocked down and thrown fighters as lying, and a standing one as not', () => {
    expect(fighterLyingOnFloor(fighter())).toBe(false);
    for (const extra of [
      { koTimer: 30 }, { eliminated: true }, { downTicks: KNOCKDOWN_TICKS - 20 }, { thrownBy: 'P2' as const },
    ]) {
      expect(fighterLyingOnFloor(fighter(extra)), JSON.stringify(extra)).toBe(true);
    }
  });
});
