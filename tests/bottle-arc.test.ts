import { describe, expect, it } from 'vitest';
import {
  THROW_HIT_HEIGHT, THROW_START_VZ, THROW_START_Z, createState, step,
} from '../src/game/simulation/step';
import type { Fighter, GameState, PlayerInput } from '../src/game/simulation/types';

/**
 * Owner feedback 2026-12-24: a bottle released at knee height looked like it
 * was rolling. It now leaves at chest height on a flat arc.
 */
const punch: PlayerInput = { playerId: 'P1', moveX: 0, moveY: 0, jump: false, punch: true };

function thrown(target: Partial<Fighter>): GameState {
  const base = createState(['P1', 'P2'], 'fighting');
  return {
    ...base,
    objects: [{ id: 'O1', kind: 'bottle', x: 100, y: 150, z: 12, state: 'held', holder: 'P1' }],
    fighters: [
      { ...base.fighters[0], x: 100, y: 150, facing: 1 },
      { ...base.fighters[1], x: 300, y: 150, ...target },
    ],
  };
}

/** The bottle's path until it is gone, with the final health of the target. */
function fly(target: Partial<Fighter>): { heights: number[]; reach: number; health: number } {
  // The punch winds up; the bottle leaves the hand a few ticks later.
  let state = step(thrown(target), [punch]);
  for (let tick = 0; tick < 10 && state.objects?.[0]?.state === 'held'; tick++) state = step(state, []);
  // A target right in front is hit on the release tick, so nothing may be left.
  expect(state.objects?.[0]?.state ?? 'broken').not.toBe('held');
  const heights: number[] = [];
  let reach = 0;
  for (let tick = 0; tick < 60 && state.objects?.length; tick++) {
    heights.push(state.objects[0]!.z);
    reach = state.objects[0]!.x - 100;
    state = step(state, []);
  }
  return { heights, reach, health: state.fighters[1]!.health };
}

describe('bottle throw arc', () => {
  it('leaves at chest height and stays up for most of the flight', () => {
    expect([THROW_START_Z, THROW_START_VZ, THROW_HIT_HEIGHT]).toEqual([26, 1.5, 32]);
    const { heights, reach } = fly({});
    expect(heights[0]).toBe(THROW_START_Z + THROW_START_VZ);
    expect(Math.max(...heights)).toBeLessThanOrEqual(THROW_HIT_HEIGHT);
    expect(heights.filter(z => z >= 20).length).toBeGreaterThan(heights.length / 2);
    // The range is what it was (51 px before).
    expect(reach).toBeGreaterThanOrEqual(45);
    expect(reach).toBeLessThanOrEqual(57);
  });

  it.each([8, 20, 32, 44, 56])('hits a standing fighter %i px ahead', distance => {
    expect(fly({ x: 100 + distance }).health).toBe(80);
  });

  it('hits a fighter in the middle of a jump', () => {
    expect(fly({ x: 130, z: 40, vz: 0 }).health).toBe(80);
  });

  it('still falls short of a distant fighter', () => {
    expect(fly({ x: 180 }).health).toBe(100);
  });
});
