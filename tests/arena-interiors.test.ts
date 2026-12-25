import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error untyped build script
import { LIMITS, measure } from '../scripts/art/arena/check.mjs';
// @ts-expect-error untyped build script
import { composite, renderArena } from '../scripts/art/arena/kit.mjs';
// @ts-expect-error untyped build script
import { decodePng } from '../scripts/art/pixelkit.mjs';
import { ARENA_MANIFESTS } from '../src/game/presentation/arenaVisuals';
import { expectSamePixels } from './samePixels';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url));

describe('K-kauppa and Ravintola Mesku backdrops', { timeout: 30_000 }, () => {
  it.each([
    ['kkauppa', 'K-KAUPPA'],
    ['mesku', 'RAVINTOLA MESKU'],
  ] as const)('%s ships its rendered layout, keeps its name and stays readable', (arena, name) => {
    const layout = JSON.parse(read(`docs/visual/references/${arena}/layout.tmj`).toString('utf8'));
    const signs = layout.layers.flatMap((l: any) => l.objects ?? []).filter((o: any) => o.type === 'sign')
      .map((o: any) => o.properties.find((p: any) => p.name === 'text').value);
    expect(signs).toContain(name);
    const shipped = decodePng(read(`public/${ARENA_MANIFESTS[arena].variants.retro.backdropPath}`));
    expectSamePixels(shipped, composite(renderArena(layout)));
    const result = measure(shipped);
    for (const [key, limit] of Object.entries(LIMITS as Record<string, number>)) expect(result[key], key).toBeLessThanOrEqual(limit);
  });
});
