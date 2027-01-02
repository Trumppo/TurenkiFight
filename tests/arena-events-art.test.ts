import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error untyped build script
import { renderHazardArt } from '../scripts/art/hazards.mjs';
// @ts-expect-error untyped build script
import { decodePng } from '../scripts/art/pixelkit.mjs';
import {
  EVENT_ARRIVAL_TICKS, EVENT_DEPARTURE_TICKS, EVENT_SKINS, eventArtPath, eventArtX, eventDirection,
} from '../src/game/presentation/arenaTelegraph';
import { CUE_LIMITS } from '../src/game/presentation/audio/mixLevels';
import { CUE_SOUNDS } from '../src/game/presentation/audio/soundBank';
import { localMatchSetup, matchOptionsSummary } from '../src/game/presentation/localMatchOptions';
import { VIEWPORT } from '../src/game/presentation/viewport';
import { ARENA_RULES, ARENA_RULE_IDS, hazardActiveStart } from '../src/game/simulation/arenas';

describe('arena event presentation', () => {
  it('ships exactly what the art script renders', () => {
    const art = renderHazardArt() as Record<string, { data: Uint8Array }>;
    const used = Object.values(EVENT_SKINS).flatMap(skin => skin.art?.frames ?? []);
    expect(Object.keys(art).sort()).toEqual(used.map(name => `${name}.png`).sort());
    for (const name of used) {
      const file = new URL(`../public/${eventArtPath(name)}`, import.meta.url);
      expect(existsSync(file), name).toBe(true);
      expect(Buffer.from(decodePng(readFileSync(file)).data).equals(Buffer.from(art[`${name}.png`]!.data)), name).toBe(true);
    }
  });

  it('gives every arena its own place, warning word and warning sound', () => {
    const skins = ARENA_RULE_IDS.map(id => EVENT_SKINS[id]);
    for (const key of ['place', 'coming', 'warningCue'] as const) {
      expect(new Set(skins.map(skin => skin[key])).size, key).toBe(ARENA_RULE_IDS.length);
    }
    for (const skin of skins) {
      for (const cue of [skin.warningCue, skin.activeCue]) {
        if (!cue) continue;
        expect(CUE_SOUNDS[cue], cue).toBeDefined();
        expect(CUE_LIMITS[cue], cue).toBeDefined();
      }
    }
  });

  /** Every arena whose event drives in, with the width of its art in world units. */
  const moving = ARENA_RULE_IDS.flatMap(id => {
    const art = EVENT_SKINS[id].art;
    if (!art) return [];
    const png = decodePng(readFileSync(new URL(`../public/${eventArtPath(art.frames[0]!)}`, import.meta.url)));
    return [{ id, hazard: ARENA_RULES[id].hazard!, width: png.width * VIEWPORT.logicalWidth / 640 }];
  });
  const screen = VIEWPORT.logicalWidth;

  it('moves art in the five arenas that have a vehicle or a crowd', () => {
    expect(moving.map(event => event.id)).toEqual(['station', 'mesku', 'tyovaentalo', 'koulu', 'sokeritehdas']);
  });

  for (const { id, hazard, width } of moving) {
    it(`${id}: is in place exactly when the danger starts and gone exactly when it ends, both ways`, () => {
      const activeStart = hazardActiveStart(hazard);
      const arrive = activeStart - EVENT_ARRIVAL_TICKS;
      const leave = hazard.periodTicks - EVENT_DEPARTURE_TICKS;
      for (const [cycle, direction] of [[0, -1], [1, 1], [2, -1]] as const) {
        const at = (phaseTick: number) => eventArtX(cycle * hazard.periodTicks + phaseTick, hazard, width, false);
        expect(eventDirection(cycle * hazard.periodTicks, hazard)).toBe(direction);
        expect(eventDirection((cycle + 1) * hazard.periodTicks - 1, hazard)).toBe(direction);
        // Away until the last 30 ticks of the warning, then wholly off screen on the entry side.
        expect(at(arrive - 1)).toBeNull();
        expect(at(arrive)).toBe(direction < 0 ? screen : Math.round(-width));
        // Still on its way on the last warning tick, standing from the first dangerous one.
        const stop = at(activeStart)!;
        expect((at(activeStart - 1)! - stop) * -direction).toBeGreaterThan(0);
        for (let tick = activeStart; tick <= leave; tick++) expect(at(tick), `tick ${tick}`).toBe(stop);
        // Standing, it covers most of the lane, and a long one shows its front.
        expect(Math.min(stop + width, 368) - Math.max(stop, 16)).toBeGreaterThan(300);
        if (width > screen) expect(direction < 0 ? stop : stop + width).toBe(direction < 0 ? 16 : screen - 16);
        // One direction of travel all the way: in, stop, out.
        let last = at(arrive)!;
        for (let tick = arrive + 1; tick < hazard.periodTicks; tick++) {
          const x = at(tick)!;
          expect((x - last) * direction, `tick ${tick}`).toBeGreaterThanOrEqual(0);
          last = x;
        }
        expect((at(leave + 1)! - stop) * direction).toBeGreaterThan(0);
        // Nearly out on the last dangerous tick, not drawn at all after it.
        const final = at(hazard.periodTicks - 1)!;
        const visible = Math.max(0, Math.min(final + width, screen) - Math.max(final, 0));
        expect(visible).toBeLessThan(screen / 5);
        expect(at(hazard.periodTicks)).toBeNull();
      }
    });

    it(`${id}: under reduced motion it only stands, for exactly the dangerous ticks`, () => {
      for (const cycle of [0, 1]) {
        const at = (phaseTick: number, reduced: boolean) =>
          eventArtX(cycle * hazard.periodTicks + phaseTick, hazard, width, reduced);
        const activeStart = hazardActiveStart(hazard);
        const stop = at(activeStart, false);
        expect(at(activeStart - 1, true)).toBeNull();
        for (let tick = activeStart; tick < hazard.periodTicks; tick++) expect(at(tick, true), `tick ${tick}`).toBe(stop);
        expect(at(hazard.periodTicks, true)).toBeNull();
      }
    });
  }
  it('keeps events on in the local lobby unless the option switches them off', () => {
    const chosen = { botDifficulty: 'normal', items: true, hazards: true, durationMinutes: 2, seriesLength: 1 } as const;
    expect(localMatchSetup(chosen)).toEqual({});
    expect(matchOptionsSummary(chosen)).toBe('');
    expect(localMatchSetup({ ...chosen, hazards: false })).toEqual({ hazards: false });
    expect(matchOptionsSummary({ ...chosen, hazards: false })).toContain('EVENTS OFF');
  });
});
