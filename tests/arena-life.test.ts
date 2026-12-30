import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error untyped build script
import { PIGEON_HEIGHT, PIGEON_WIDTH, renderArenaLife } from '../scripts/art/arenaLife.mjs';
// @ts-expect-error untyped build script
import { decodePng } from '../scripts/art/pixelkit.mjs';
import {
  PIGEON_ART_PATH, PIGEON_ART_SIZE, PIGEON_DEPTH, PIGEON_FIRST_TICK, PIGEON_FLIGHT_TICKS, PIGEON_FRAME, PIGEON_PERCH,
  PIGEON_PERIOD_TICKS, PIGEON_VISIT_TICKS, pigeonAt,
} from '../src/game/presentation/arenaLife';
import { VIEWPORT } from '../src/game/presentation/viewport';
import { ARENA_RULES } from '../src/game/simulation/arenas';

const perched = PIGEON_FIRST_TICK + PIGEON_FLIGHT_TICKS;
/** Art pixels per world unit: the backdrop is 640 wide, the world 384. */
const ART_PER_WORLD = 640 / VIEWPORT.logicalWidth;

describe('station pigeon', () => {
  it('ships exactly what the art script renders, one frame per pose', () => {
    expect([PIGEON_WIDTH, PIGEON_HEIGHT]).toEqual([PIGEON_ART_SIZE.width, PIGEON_ART_SIZE.height]);
    const art = renderArenaLife()['pigeon.png'] as { width: number; height: number; data: Uint8Array };
    expect(art.width).toBe(PIGEON_ART_SIZE.width * Object.keys(PIGEON_FRAME).length);
    const file = new URL(`../public/${PIGEON_ART_PATH}`, import.meta.url);
    expect(existsSync(file)).toBe(true);
    expect(Buffer.from(decodePng(readFileSync(file)).data).equals(Buffer.from(art.data))).toBe(true);
  });

  it('visits rarely: away until the first visit and between visits', () => {
    expect(pigeonAt(0, true)).toBeNull();
    expect(pigeonAt(PIGEON_FIRST_TICK - 1, true)).toBeNull();
    expect(pigeonAt(PIGEON_FIRST_TICK, true)).not.toBeNull();
    expect(pigeonAt(PIGEON_FIRST_TICK + PIGEON_VISIT_TICKS - 1, true)).not.toBeNull();
    expect(pigeonAt(PIGEON_FIRST_TICK + PIGEON_VISIT_TICKS, true)).toBeNull();
    expect(pigeonAt(PIGEON_FIRST_TICK + PIGEON_PERIOD_TICKS, true)).toEqual(pigeonAt(PIGEON_FIRST_TICK, true));
    expect(PIGEON_VISIT_TICKS / PIGEON_PERIOD_TICKS).toBeLessThan(0.25);
  });

  it('flies in from off the screen, sits, and leaves over the top edge', () => {
    const start = pigeonAt(PIGEON_FIRST_TICK, true)!;
    expect(start.x + PIGEON_ART_SIZE.width / 2).toBeLessThanOrEqual(0);
    expect(pigeonAt(perched, true)).toEqual({ ...PIGEON_PERCH, frame: PIGEON_FRAME.sit });
    const frames = new Set<number>();
    for (let tick = perched; tick < perched + PIGEON_VISIT_TICKS - 2 * PIGEON_FLIGHT_TICKS; tick++) {
      const pose = pigeonAt(tick, true)!;
      expect([pose.x, pose.y]).toEqual([PIGEON_PERCH.x, PIGEON_PERCH.y]);
      frames.add(pose.frame);
    }
    expect([...frames].sort()).toEqual([PIGEON_FRAME.sit, PIGEON_FRAME.look, PIGEON_FRAME.peck]);
    // Origin is at the feet: at or above the top edge, nothing of the bird is left.
    expect(pigeonAt(PIGEON_FIRST_TICK + PIGEON_VISIT_TICKS - 1, true)!.y).toBeLessThan(0);
  });

  it('is a function of the match tick alone', () => {
    for (const tick of [0, PIGEON_FIRST_TICK + 7, perched + 130, perched + 600, 123_456]) {
      expect(pigeonAt(tick, true)).toEqual(pigeonAt(tick, true));
    }
    const source = readFileSync(new URL('../src/game/presentation/arenaLife.ts', import.meta.url), 'utf8');
    expect(source).not.toMatch(/Math\.random|Date\.|performance\.|setTimeout|delayedCall|\.tweens/);
  });

  it('sits still the whole time without motion', () => {
    for (const tick of [0, PIGEON_FIRST_TICK, perched + 130, PIGEON_FIRST_TICK + PIGEON_VISIT_TICKS + 1]) {
      expect(pigeonAt(tick, false)).toEqual({ ...PIGEON_PERCH, frame: PIGEON_FRAME.sit });
    }
  });

  it('stays above the fighting floor and the event lane, behind everything in the fight', () => {
    const highestLane = ARENA_RULES.station.hazard!.band.minY * ART_PER_WORLD;
    for (let tick = PIGEON_FIRST_TICK; tick < PIGEON_FIRST_TICK + PIGEON_VISIT_TICKS; tick++) {
      // The express is 72 art pixels high with its wheels at world 126.
      expect(pigeonAt(tick, true)!.y).toBeLessThan(Math.min(highestLane, 126 * ART_PER_WORLD - 72));
    }
    // Station layers are drawn at -99; zone, lights, event art and fighters are all above zero.
    expect(PIGEON_DEPTH).toBeGreaterThan(-99);
    expect(PIGEON_DEPTH).toBeLessThan(0);
  });
});
