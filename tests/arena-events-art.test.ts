import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error untyped build script
import { renderHazardArt } from '../scripts/art/hazards.mjs';
// @ts-expect-error untyped build script
import { decodePng } from '../scripts/art/pixelkit.mjs';
import { EVENT_LEAD_TICKS, EVENT_SKINS, eventArtPath, eventArtX } from '../src/game/presentation/arenaTelegraph';
import { PLACEHOLDER_CUE_ASSETS } from '../src/game/presentation/audio/audioAssets';
import { CUE_LIMITS } from '../src/game/presentation/audio/mixLevels';
import { localMatchSetup, matchOptionsSummary } from '../src/game/presentation/localMatchOptions';
import { ARENA_RULES, ARENA_RULE_IDS, hazardActiveStart } from '../src/game/simulation/arenas';

const hazard = ARENA_RULES.station.hazard!;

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
        expect(PLACEHOLDER_CUE_ASSETS[cue], cue).toBeDefined();
        expect(CUE_LIMITS[cue], cue).toBeDefined();
      }
    }
  });

  it('brings the art in from the right and takes it out on the left by the end of the event', () => {
    const start = hazardActiveStart(hazard) - EVENT_LEAD_TICKS;
    expect(eventArtX(start - 1, hazard, 200, false)).toBeNull();
    expect(eventArtX(start, hazard, 200, false)).toBe(384);
    expect(eventArtX(hazard.periodTicks - 1, hazard, 200, false)).toBeLessThan(-190);
    let last = 385;
    for (let tick = start; tick < hazard.periodTicks; tick++) {
      const x = eventArtX(tick, hazard, 200, false)!;
      expect(x).toBeLessThan(last);
      last = x;
    }
  });

  it('holds still in the middle under reduced motion, and only while it is dangerous', () => {
    expect(eventArtX(hazardActiveStart(hazard) - 1, hazard, 200, true)).toBeNull();
    expect(eventArtX(hazardActiveStart(hazard), hazard, 200, true)).toBe(92);
    expect(eventArtX(hazard.periodTicks - 1, hazard, 200, true)).toBe(92);
  });

  it('keeps events on in the local lobby unless the option switches them off', () => {
    const chosen = { botDifficulty: 'normal', items: true, hazards: true, durationMinutes: 2, seriesLength: 1 } as const;
    expect(localMatchSetup(chosen)).toEqual({});
    expect(matchOptionsSummary(chosen)).toBe('');
    expect(localMatchSetup({ ...chosen, hazards: false })).toEqual({ hazards: false });
    expect(matchOptionsSummary({ ...chosen, hazards: false })).toContain('EVENTS OFF');
  });
});
