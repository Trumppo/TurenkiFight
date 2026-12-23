import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { pixelArtEnabled, SHEET_TAGS, sheetFrameIndex, sheetTagFor } from '../src/game/presentation/fighterArt';
import { frameAt, parseSpriteSheet } from '../src/game/presentation/spriteSheet';
import { STATION_LAYERS, stationLayerPath } from '../src/game/presentation/stationLayers';
import { MOVES } from '../src/game/simulation/step';

const asset = (path: string) => readFileSync(new URL(`../public/${path}`, import.meta.url));
const pngSize = (png: Buffer) => [png.readUInt32BE(16), png.readUInt32BE(20)];
const json = JSON.parse(asset('assets/fighters/p1.json').toString('utf8'));
const sheet = parseSpriteSheet(json);
const cell = { x: 0, y: 0, w: 8, h: 8, duration: 100 };

describe('P1 sprite sheet', () => {
  it('has every tag the game draws, inside the committed image', () => {
    const [width, height] = pngSize(asset('assets/fighters/p1.png'));
    for (const tag of SHEET_TAGS) {
      const run = sheet.tags.get(tag);
      expect(run?.length, tag).toBeGreaterThan(0);
      for (const frame of run!) {
        expect(frame.x + frame.w).toBeLessThanOrEqual(width);
        expect(frame.y + frame.h).toBeLessThanOrEqual(height);
      }
    }
    expect(sheet.slices.get('pivot')).toMatchObject({ x: 80, y: 108 });
  });

  it('reads the hash layout like the array layout', () => {
    const frames = Object.fromEntries(json.frames.map((frame: { filename: string }) => [frame.filename, frame]));
    expect(parseSpriteSheet({ ...json, frames })).toEqual(sheet);
  });

  it('rejects exports that would move the foot anchor', () => {
    const [first, ...rest] = json.frames;
    expect(() => parseSpriteSheet({ ...json, frames: [{ ...first, trimmed: true }, ...rest] })).toThrow(/trim/);
    expect(() => parseSpriteSheet({ ...json, frames: [] })).toThrow(/no frames/);
    expect(() => parseSpriteSheet({ ...json, meta: { frameTags: [{ name: 'idle', from: 0, to: 999 }] } })).toThrow(/tag/);
  });
});

describe('frame choice', () => {
  it.each([['punch', 1], ['kick', 2], ['jumpkick', 1]] as const)(
    '%s starts extended on the first active tick', (move, extended) => {
      const { startup, active, recovery } = MOVES[move];
      const total = startup + active + recovery;
      const at = (elapsed: number) => sheetFrameIndex(
        sheet.tags.get(move)!, move, { attackFrames: total - elapsed, vz: 0 }, 0, 0);
      expect(at(startup - 1)).toBeLessThan(extended);
      expect(at(startup)).toBe(extended);
      expect(at(total - 1)).toBe(sheet.tags.get(move)!.length - 1);
    });

  it('follows vertical speed in a jump and holds the last KO frame', () => {
    const run = sheet.tags.get('jump')!;
    const jump = (vz: number) => sheetFrameIndex(run, 'jump', { attackFrames: 0, vz }, 0, 0);
    expect([jump(5.2), jump(0), jump(-5.2)]).toEqual([0, 1, 2]);
    const ko = sheet.tags.get('ko')!;
    expect(sheetFrameIndex(ko, 'ko', { attackFrames: 0, vz: 0 }, 9000, 9000)).toBe(ko.length - 1);
  });

  it('loops by time, reverses a backwards walk and maps poses without their own run', () => {
    expect([frameAt([cell, cell], 0, true), frameAt([cell, cell], 150, true), frameAt([cell, cell], 250, true)])
      .toEqual([0, 1, 0]);
    const walk = sheet.tags.get('walk')!;
    const fighter = { attackFrames: 0, vz: 0 };
    expect(sheetFrameIndex(walk, 'walk', fighter, 0, 0, true)).toBe(walk.length - 1);
    expect([sheetTagFor('depth'), sheetTagFor('respawn'), sheetTagFor('kick')]).toEqual(['walk', 'idle', 'kick']);
  });
});

describe('station layers and the classic switch', () => {
  it('ships every layer at the render resolution', () => {
    for (const { name } of STATION_LAYERS) expect(pngSize(asset(stationLayerPath(name))), name).toEqual([640, 360]);
  });

  it('turns the new art off only on request', () => {
    expect(pixelArtEnabled('?arena=station')).toBe(true);
    expect(pixelArtEnabled('?art=classic')).toBe(false);
  });
});
