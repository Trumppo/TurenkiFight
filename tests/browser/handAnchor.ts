import { readFileSync } from 'node:fs';

/** Where the drawn hand is, relative to a fighter sprite, computed from the committed art. */
const p1 = JSON.parse(readFileSync('public/assets/fighters/p1.json', 'utf8'));
const PIVOT = { x: 80, y: 108 };

export function handOffset(texture: string, facing: number): { x: number; y: number } {
  const sheet = /^sheet-fighter-P1-([a-z-]+)-(\d+)$/.exec(texture);
  if (sheet) {
    const name = sheet[1] === 'depth' ? 'walk' : sheet[1] === 'respawn' ? 'idle' : sheet[1];
    const tag = p1.meta.frameTags.find((t: { name: string }) => t.name === name);
    const { hand } = p1.frames[tag.from + Number(sheet[2])];
    return { x: (hand.x - PIVOT.x) * 0.6 * facing, y: (hand.y - PIVOT.y) * 0.6 };
  }
  // Code-drawn fighter, standing: the front hand of the 88x112 frame, anchored at (44,112).
  const idle = /^local-fighter-P\d-idle-([0-3])$/.exec(texture);
  if (!idle) throw new Error(`no expected hand for ${texture}`);
  const bob = [0, -1, -2, -1][Number(idle[1])]!;
  return { x: (62 - 44) * 0.5 * facing, y: (47 + bob - 112) * 0.5 };
}
