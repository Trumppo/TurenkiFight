/**
 * ARENA-SOKERITEHDAS art: the sugar factory's backdrop is a hand-placed redraw
 * (no photograph traced) and the beet wagons are drawn for the back track.
 * See docs/ARENA_SOKERITEHDAS.md.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error untyped build script
import { measure, LIMITS } from '../scripts/art/arena/check.mjs';
// @ts-expect-error untyped build script
import { composite, renderArena } from '../scripts/art/arena/kit.mjs';
// @ts-expect-error untyped build script
import { decodePng } from '../scripts/art/pixelkit.mjs';
// @ts-expect-error untyped build script
import { BEET_HEIGHT, BEET_WIDTH, renderBeetWagons } from '../scripts/art/hazards.mjs';
import { ARENA_MANIFESTS, resolveArenaSelection } from '../src/game/presentation/arenaVisuals';
import { EVENT_SKINS } from '../src/game/presentation/arenaTelegraph';
import { expectSamePixels } from './samePixels';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url));
const LAYOUT = 'docs/visual/references/turenki-sokeritehdas/layout.tmj';
const layout = () => JSON.parse(read(LAYOUT).toString('utf8')) as {
  properties: { name: string; value: unknown }[];
  layers: { type: string; objects?: { type: string; properties?: { name: string; value: unknown }[] }[] }[];
};

describe('Turengin sokeritehdas art', () => {
  it('is an outdoor arena that the manifest and the selection both know', () => {
    expect(ARENA_MANIFESTS.sokeritehdas.outdoor).toBe(true);
    expect(resolveArenaSelection('?arena=sokeritehdas')).toMatchObject({
      notice: null, backdropPath: 'assets/sokeritehdas/backdrop.png',
    });
  });

  it('ships exactly what its layout renders, drawn without any photograph', () => {
    const map = layout();
    expect(map.layers.filter(layer => layer.type === 'imagelayer')).toEqual([]);
    expect(map.properties.find(p => p.name === 'credit')).toBeUndefined();
    const shipped = decodePng(read(`public/${ARENA_MANIFESTS.sokeritehdas.variants.retro.backdropPath}`));
    expectSamePixels(shipped, composite(renderArena(map)));
    const result = measure(shipped) as Record<string, number>;
    for (const [limit, max] of Object.entries(LIMITS as Record<string, number>)) {
      expect(result[limit], limit).toBeLessThanOrEqual(max);
    }
  });

  it('has its back-track rails and its name board', () => {
    const objects = layout().layers.flatMap(layer => layer.objects ?? []);
    const rail = objects.find(o => o.type === 'rail' && o.properties?.some(p => p.name === 'colour' && p.value === '#8d8797'));
    expect(rail).toBeDefined();
    const signs = objects.filter(o => o.type === 'sign').map(o => o.properties!.find(p => p.name === 'text')!.value);
    expect(signs).toContain('TURENGIN SOKERI');
  });

  it('draws shunting wagons for the back track, wider than the 300-unit stretch they cover', () => {
    const wagons = renderBeetWagons();
    expect(wagons.width).toBe(BEET_WIDTH);
    expect(wagons.height).toBe(BEET_HEIGHT);
    expect(BEET_WIDTH).toBeGreaterThan(300);
    // Facing left: the engine's cab glass is to the right of its nose, with none at the far left.
    const glassColumns = (from: number, to: number) => {
      let found = false;
      for (let x = from; x < to; x++) for (let y = 0; y < BEET_HEIGHT; y++) {
        const [r, g, b] = wagons.get(x, y);
        if (r === 0x8f && g === 0xb4 && b === 0xc9) found = true;
      }
      return found;
    };
    expect(glassColumns(60, 120)).toBe(true);
    expect(glassColumns(0, 40)).toBe(false);
    expect(EVENT_SKINS.sokeritehdas.art?.frames).toEqual(['beet-wagons']);
    expect(EVENT_SKINS.sokeritehdas.art?.depth).toBeLessThanOrEqual(123);
  });
});
