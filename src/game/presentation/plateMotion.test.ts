import { describe, expect, it } from 'vitest';
import { botInput } from '../input/botPolicy';
import { createState, step } from '../simulation/step';
import type { Fighter, GameState } from '../simulation/types';
import { CrowdPlateFader, fighterBodyBox, plateBox, type CrowdPlateEntry, type CrowdPlateReading } from './crowdPlates';
import { localFighterMarkerPosition } from './localFighterArt';
import { clampPlatePoint, platesClear, type PlatePoint } from './plateSeparation';
import { fighterLyingOnFloor } from './teamMarker';

/**
 * Moving fighters: a headless bot match, eight fighters, one minute of game time.
 * Every frame the plates go through the same code the scenes use (anchor from
 * localFighterMarkerPosition, then the fader). Checks what the eye would see:
 * plates stay on their anchors unless covered, never overlap, and do not flip sides.
 */

const IDS = Array.from({ length: 8 }, (_, index) => `P${index + 1}`);
const TICKS = 3600;
const FPS = 60;
const SEEDS = [1, 2];

interface MatchStats {
  frames: number;
  walkingFrames: number;
  jumpingFrames: number;
  respawns: number;
  uncoveredChecks: number;
  uncoveredOffAnchor: number;
  overlapFrames: number;
  /** A covered plate changing the side it sits on, between two frames where it is displaced. */
  sideFlips: number;
  /** Plate-frames spent displaced (covered), for the flip rate. */
  displacedFrames: number;
  /** Largest move of a plate relative to its own anchor, in one frame (px). */
  largestRelativeStep: number;
}

const offsetOf = (reading: CrowdPlateReading, anchor: PlatePoint) => ({ x: reading.x - anchor.x, y: reading.y - anchor.y });
const sign = (value: number) => (value > 0 ? 1 : value < 0 ? -1 : 0);

function playMatch(seed: number): MatchStats {
  let state: GameState = createState(IDS, 'fighting');
  const fader = new CrowdPlateFader();
  const previous = new Map<string, { anchor: PlatePoint; offset: PlatePoint }>();
  const previousFighter = new Map<string, Fighter>();
  const stats: MatchStats = {
    frames: 0, walkingFrames: 0, jumpingFrames: 0, respawns: 0, uncoveredChecks: 0, uncoveredOffAnchor: 0,
    overlapFrames: 0, sideFlips: 0, displacedFrames: 0, largestRelativeStep: 0,
  };

  for (let tick = 0; tick < TICKS && state.phase !== 'results'; tick++) {
    state = step(state, state.fighters.map(fighter => botInput(state, fighter.id, seed)));
    if (state.phase !== 'fighting') continue;

    let walking = false, jumping = false;
    const entries: CrowdPlateEntry[] = state.fighters.map(fighter => {
      const before = previousFighter.get(fighter.id);
      if (before && before.x !== fighter.x) walking = true;
      if (before && before.koTimer > 0 && fighter.koTimer === 0 && !fighter.eliminated && fighter.health > 0) stats.respawns++;
      if (fighter.z > 0) jumping = true;
      previousFighter.set(fighter.id, { ...fighter });
      const mark = localFighterMarkerPosition(fighter, fighter.id, undefined);
      return {
        id: fighter.id,
        plate: plateBox(mark.x, mark.y),
        body: fighterBodyBox({ x: Math.round(fighter.x), y: Math.round(fighter.y) - Math.round(fighter.z) }, fighterLyingOnFloor(fighter)),
        bot: true, own: false, team: false,
        out: fighter.health <= 0 || fighter.koTimer > 0 || !!fighter.eliminated,
        lying: fighterLyingOnFloor(fighter),
      };
    });
    const readings = fader.update(tick * 1000 / FPS, entries, false);
    stats.frames++;
    if (walking) stats.walkingFrames++;
    if (jumping) stats.jumpingFrames++;

    const anchors = entries.map(entry => clampPlatePoint({ x: entry.plate.x, y: entry.plate.y }));
    readings.forEach((reading, index) => {
      const anchor = anchors[index]!;
      const offset = offsetOf(reading, anchor);
      const covered = anchors.some((other, otherIndex) =>
        otherIndex !== index && !platesClear(anchor, other));
      if (!covered) {
        stats.uncoveredChecks++;
        if (offset.x !== 0 || offset.y !== 0) stats.uncoveredOffAnchor++;
      } else {
        stats.displacedFrames++;
      }
      const last = previous.get(reading.id);
      if (last) {
        const step = Math.hypot(offset.x - last.offset.x, offset.y - last.offset.y);
        // A move of the anchor carries the offset with it: only the offset change counts.
        stats.largestRelativeStep = Math.max(stats.largestRelativeStep, step);
        const bothDisplaced = (last.offset.x !== 0 || last.offset.y !== 0) && (offset.x !== 0 || offset.y !== 0);
        if (bothDisplaced && (sign(last.offset.x) * sign(offset.x) < 0 || sign(last.offset.y) * sign(offset.y) < 0)) {
          stats.sideFlips++;
        }
      }
      previous.set(reading.id, { anchor, offset });
    });

    for (let i = 0; i < readings.length; i++) {
      for (let j = i + 1; j < readings.length; j++) {
        if (!platesClear(readings[i]!, readings[j]!)) {
          stats.overlapFrames++;
          i = readings.length;
          break;
        }
      }
    }
  }
  return stats;
}

describe('hysteresis through the fader', () => {
  const at = (id: string, x: number, y: number): CrowdPlateEntry => ({
    id, plate: plateBox(x, y - 64), body: fighterBodyBox({ x, y }, false),
    bot: true, own: false, team: false, out: false, lying: false,
  });

  it('a covered plate keeps its side on the next frame after its cover walks away', () => {
    const fader = new CrowdPlateFader();
    // P3 stands one row above P1 and P2, which share a spot: P2 is covered and must go to a free spot.
    const first = fader.update(0, [at('P1', 200, 170), at('P2', 200, 170), at('P3', 200, 155)], false)[1]!;
    expect(first.x === first.anchorX && first.y === first.anchorY, 'P2 starts displaced').toBe(false);
    // P3 walks off. P2's spot is free now, but P1 still covers its anchor, so P2 keeps the side it had.
    // Without the offsets carried between frames, P2 would jump back to the spot above P1.
    const second = fader.update(16, [at('P1', 200, 170), at('P2', 200, 170), at('P3', 300, 170)], false)[1]!;
    expect(second.x).toBe(first.x);
    expect(second.y).toBe(first.y);
  });
});

describe('plates of moving fighters (headless bot match)', () => {
  const matches = SEEDS.map(seed => ({ seed, stats: playMatch(seed) }));
  const total = matches.reduce((sum, match) => {
    for (const key of Object.keys(sum) as Array<keyof MatchStats>) sum[key] += match.stats[key] as number;
    return sum;
  }, {
    frames: 0, walkingFrames: 0, jumpingFrames: 0, respawns: 0, uncoveredChecks: 0, uncoveredOffAnchor: 0,
    overlapFrames: 0, sideFlips: 0, displacedFrames: 0, largestRelativeStep: 0,
  } as MatchStats);

  it('the match covers walking, jumping and respawns', () => {
    expect(total.walkingFrames, 'frames with a fighter walking').toBeGreaterThan(0);
    expect(total.jumpingFrames, 'frames with a fighter in the air').toBeGreaterThan(0);
    expect(total.respawns, 'respawns').toBeGreaterThan(0);
  });

  it('an uncovered plate is drawn exactly on its anchor through walking, jumping and respawn', () => {
    expect(total.uncoveredChecks).toBeGreaterThan(0);
    expect(total.uncoveredOffAnchor).toBe(0);
  });

  it('no frame has overlapping plates', () => {
    expect(total.overlapFrames).toBe(0);
  });

  it('a covered plate changes sides at most 0.5 times per second of displacement', () => {
    // Measured on the two seeds: 0.32 per displaced plate-second (117 flips over 368 plate-seconds).
    // The bound is a limit, not a target: a flip is allowed when the crowd really changes.
    const displacedSeconds = total.displacedFrames / FPS;
    const flipsPerSecond = displacedSeconds > 0 ? total.sideFlips / displacedSeconds : 0;
    expect(flipsPerSecond).toBeLessThanOrEqual(0.5);
  });
});
