import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error untyped build script
import { axisMap, composite, renderArena } from '../scripts/art/arena/kit.mjs';
// @ts-expect-error untyped build script
import { LIMITS, measure } from '../scripts/art/arena/check.mjs';
// @ts-expect-error untyped build script
import { Img } from '../scripts/art/pixelkit.mjs';
import { expectSamePixels } from './samePixels';

const layout = () => JSON.parse(readFileSync(
  new URL('../docs/visual/references/turenki-tyovaentalo/layout.tmj', import.meta.url), 'utf8'));

// Full-canvas renders take seconds when the whole suite runs in parallel.
describe('photo-traced arena pipeline', { timeout: 30_000 }, () => {
  it('maps photo coordinates piecewise and extrapolates at the ends', () => {
    const map = axisMap('100:10,200:30,400:50');
    expect([map(100), map(150), map(300), map(0), map(500)]).toEqual([10, 20, 40, -10, 60]);
    expect(() => axisMap('1:2')).toThrow(/Bad axis map/);
  });

  it('renders the pilot deterministically and within the readability limits', () => {
    const first = composite(renderArena(layout()));
    expect([first.width, first.height]).toEqual([640, 360]);
    expectSamePixels(composite(renderArena(layout())), first);
    const result = measure(first);
    for (const [name, limit] of Object.entries(LIMITS as Record<string, number>)) expect(result[name], name).toBeLessThanOrEqual(limit);
  });

  it('keeps hand-drawn overrides on top of the generated layers', () => {
    const overrides = new Img(640, 360);
    overrides.put(3, 4, '#ff00ff');
    expect(composite(renderArena(layout(), overrides)).get(3, 4)).toEqual([255, 0, 255, 255]);
    expect(() => renderArena(layout(), new Img(10, 10))).toThrow(/640x360/);
  });

  it('names the object when a layout uses an unknown type', () => {
    const broken = layout();
    broken.layers.find((l: { name: string }) => l.name === 'building').objects[0].type = 'spaceship';
    expect(() => renderArena(broken)).toThrow(/left gable wall.*spaceship/);
  });
});
