import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FIGHTER_SHEETS } from '../src/game/presentation/fighterArt';
import { parseSpriteSheet, type SheetFrame } from '../src/game/presentation/spriteSheet';
// @ts-expect-error The art tools are plain JavaScript without declarations.
import { decodePng } from '../scripts/art/pixelkit.mjs';

const asset = (path: string) => readFileSync(new URL(`../public/${path}`, import.meta.url));
const INK = '26,16,34,255';

const roster = Object.entries(FIGHTER_SHEETS).map(([look, paths]) => {
  const sheet = parseSpriteSheet(JSON.parse(asset(paths.data).toString('utf8')));
  const image = decodePng(asset(paths.image));
  const pixel = (frame: SheetFrame, x: number, y: number): number[] => image.get(frame.x + x, frame.y + y);
  /** Opaque pixels of a frame, as "x,y". */
  const mask = (frame: SheetFrame) => {
    const out = new Set<string>();
    for (let y = 0; y < frame.h; y++) for (let x = 0; x < frame.w; x++) if (pixel(frame, x, y)[3]) out.add(`${x},${y}`);
    return out;
  };
  return { look, sheet, image, pixel, mask };
});

describe('fighter roster art', () => {
  it('ships a sheet for all eight looks with the same animation timing', () => {
    expect(roster.map(entry => entry.look)).toEqual(['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8']);
    const timing = ({ sheet }: (typeof roster)[number]) =>
      [...sheet.tags].map(([tag, run]) => `${tag}:${run.map(frame => frame.duration).join('/')}`);
    for (const entry of roster) expect(timing(entry), entry.look).toEqual(timing(roster[0]!));
  });

  it('gives every look its own standing silhouette', () => {
    const standing = roster.map(entry => ({ look: entry.look, shape: entry.mask(entry.sheet.tags.get('idle')![0]!) }));
    standing.forEach((a, index) => standing.slice(index + 1).forEach(b => {
      const different = [...a.shape].filter(p => !b.shape.has(p)).length + [...b.shape].filter(p => !a.shape.has(p)).length;
      expect(different, `${a.look} and ${b.look}`).toBeGreaterThan(200);
    }));
  });

  it.each(roster)('$look keeps every frame inside its cell', ({ sheet, pixel }) => {
    for (const [tag, run] of sheet.tags) run.forEach((frame, index) => {
      // Only the outline may touch an edge; anything else there has been cut off.
      let cut = 0;
      for (let y = 0; y < frame.h; y++) for (let x = 0; x < frame.w; x++) {
        if (x && y && x < frame.w - 1 && y < frame.h - 1) continue;
        const rgba = pixel(frame, x, y);
        if (rgba[3] && rgba.join() !== INK) cut++;
      }
      // The approved P1 frames rest up to eight pixels on the bottom row.
      expect(cut, `${tag} ${index}`).toBeLessThanOrEqual(8);
    });
  });

  it.each(roster)('$look puts the knocked out numberplate above the body', ({ sheet, mask }) => {
    const rows = [...mask(sheet.tags.get('ko')!.at(-1)!)].map(point => Number(point.split(',')[1]));
    // The plate is about ten cell pixels tall either side of its anchor.
    expect(Math.min(...rows) - sheet.slices.get('ko-marker')!.y).toBeGreaterThanOrEqual(14);
  });

  it.each(roster)('$look falls and rises through its own frames, and lies differently when knocked out', ({ sheet, mask }) => {
    expect(['knockdown', 'down', 'getup'].map(tag => sheet.tags.get(tag)!.length)).toEqual([4, 2, 3]);
    const top = (tag: string) => Math.min(...[...mask(sheet.tags.get(tag)!.at(-1)!)].map(point => Number(point.split(',')[1])));
    // Down is propped up with the head raised; a knockout lies flat.
    expect(top('ko') - top('down')).toBeGreaterThanOrEqual(10);
    expect(sheet.slices.get('down-head')).toBeDefined();
  });
});
