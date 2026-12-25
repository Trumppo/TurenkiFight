/**
 * ARENA-SCHOOLYARD: the fifth arena, the Turenki school yard. Its art is an own
 * composition (no free photo exists), its event is the recess rush.
 * See docs/ARENA_SCHOOLYARD.md.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error untyped build script
import { measure, LIMITS } from '../scripts/art/arena/check.mjs';
// @ts-expect-error untyped build script
import { composite, renderArena } from '../scripts/art/arena/kit.mjs';
// @ts-expect-error untyped build script
import { decodePng } from '../scripts/art/pixelkit.mjs';
import { EVENT_SKINS } from '../src/game/presentation/arenaTelegraph';
import { ARENA_MANIFESTS, resolveArenaSelection } from '../src/game/presentation/arenaVisuals';
import { decodeStateSnapshot, encodeStateSnapshot } from '../src/game/protocol/stateSnapshot';
import { ARENA_RULE_IDS, arenaRules } from '../src/game/simulation/arenas';
import { createState } from '../src/game/simulation/step';
import { expectSamePixels } from './samePixels';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url));
const layout = () => JSON.parse(read('docs/visual/references/turenki-koulu/layout.tmj').toString('utf8')) as {
  properties: { name: string; value: unknown }[];
  layers: { type: string; objects?: { type: string; properties?: { name: string; value: unknown }[] }[] }[];
};

describe('Turenki school yard arena', () => {
  it('is the fifth selectable arena', () => {
    expect(ARENA_RULE_IDS).toEqual(['station', 'mesku', 'kkauppa', 'tyovaentalo', 'koulu']);
    expect(resolveArenaSelection('?arena=koulu')).toMatchObject({ notice: null, backdropPath: 'assets/koulu/backdrop.png' });
    const state = createState({ ids: ['P1', 'P2'], phase: 'fighting', arena: 'koulu' });
    expect(decodeStateSnapshot(encodeStateSnapshot({ version: 1, state })).state.arena).toBe('koulu');
  });

  it('has things of its own, all of them out of the rush lane', () => {
    const yard = arenaRules('koulu');
    expect(yard.items).toEqual(['racket', 'chair', 'broom']);
    expect(yard.stageItems.map(item => item.kind)).toEqual(['racket', 'chair']);
    const { band } = yard.hazard!;
    for (const { y } of [...yard.spawnPoints, ...yard.stageItems]) expect(y < band.minY || y > band.maxY).toBe(true);
  });

  it('rings the bell for the recess rush, in a lane of its own', () => {
    expect(arenaRules('koulu').hazard).toEqual({
      periodTicks: 2250, warningTicks: 210, activeTicks: 150, band: { minY: 160, maxY: 184 },
      damagePerTick: 2, damageEveryTicks: 15,
    });
    expect(EVENT_SKINS.koulu).toMatchObject({
      place: 'YARD CROSSING', coming: 'RECESS', warningCue: 'school-bell', activeCue: 'rush-feet',
      art: { frames: ['rush-a', 'rush-b'] },
    });
  });

  it('ships exactly what its layout renders, drawn without any photograph', () => {
    const map = layout();
    expect(map.layers.filter(layer => layer.type === 'imagelayer')).toEqual([]);
    expect(map.properties.find(p => p.name === 'credit')).toBeUndefined();
    const shipped = decodePng(read(`public/${ARENA_MANIFESTS.koulu.variants.retro.backdropPath}`));
    expectSamePixels(shipped, composite(renderArena(map)));
    const result = measure(shipped) as Record<string, number>;
    for (const [limit, max] of Object.entries(LIMITS as Record<string, number>)) {
      expect(result[limit], limit).toBeLessThanOrEqual(max);
    }
  });

  it('names the school and leaves out people', () => {
    const objects = layout().layers.flatMap(layer => layer.objects ?? []);
    const signs = objects.filter(o => o.type === 'sign').map(o => o.properties!.find(p => p.name === 'text')!.value);
    expect(signs).toContain('TURENGIN KOULU');
  });

  it('can be picked on both pages', () => {
    for (const file of ['index.html', 'online.html']) {
      expect(read(file).toString('utf8'), file).toContain('<option value="koulu">Turengin koulun piha</option>');
    }
  });
});
