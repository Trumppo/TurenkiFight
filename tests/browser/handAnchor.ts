import { readFileSync } from 'node:fs';

/** Where the drawn hand is, relative to a fighter sprite, computed from the committed art. */
const sheetData = (look: string) => JSON.parse(readFileSync(`public/assets/fighters/${look.toLowerCase()}.json`, 'utf8'));
const PIVOT = { x: 80, y: 108 };

/** Where a sheet's knocked out numberplate sits, relative to a right-facing sprite. */
export function koMarkerOffset(look: string): { x: number; y: number } {
  const { bounds } = sheetData(look).meta.slices.find((slice: { name: string }) => slice.name === 'ko-marker').keys[0];
  return { x: Math.round((bounds.x - PIVOT.x) * 0.6), y: Math.round((bounds.y - PIVOT.y) * 0.6) };
}

export function handOffset(texture: string, facing: number): { x: number; y: number } {
  const sheet = /^sheet-fighter-(P\d)-([a-z-]+)-(\d+)$/.exec(texture);
  if (sheet) {
    const [, look, pose, index] = sheet;
    const data = sheetData(look!);
    const name = pose === 'depth' ? 'walk' : pose === 'respawn' ? 'idle' : pose;
    const tag = data.meta.frameTags.find((t: { name: string }) => t.name === name);
    const { hand } = data.frames[tag.from + Number(index)];
    return { x: (hand.x - PIVOT.x) * 0.6 * facing, y: (hand.y - PIVOT.y) * 0.6 };
  }
  // Code-drawn fighter, standing: the front hand of the 88x112 frame, anchored at (44,112).
  const idle = /^local-fighter-P\d-idle-([0-3])$/.exec(texture);
  if (!idle) throw new Error(`no expected hand for ${texture}`);
  const bob = [0, -1, -2, -1][Number(idle[1])]!;
  return { x: (62 - 44) * 0.5 * facing, y: (47 + bob - 112) * 0.5 };
}
