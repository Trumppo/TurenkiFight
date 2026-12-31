// The station's background life: one small pigeon that visits the roof.
// Original art, CC0, no third-party material.
//
//   node scripts/art/arenaLife.mjs
//
// writes public/assets/station/pixel/pigeon.png, one texel per render pixel:
// five 16x14 frames facing right (sit, look, peck, wings up, wings down).
// WARNING: overwrites hand edits.
//
// Same colour rule as the station backdrop: mid-valued and desaturated, so it
// never competes with the fighters.
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Img, encodePng } from './pixelkit.mjs';

export const PIGEON_WIDTH = 16;
export const PIGEON_HEIGHT = 14;

const COLORS = {
  o: '#2c2a40', // rim
  b: '#8a8fa6', // body
  w: '#636983', // wing
  l: '#b3b5c6', // wing bar
  h: '#5b6480', // head
  n: '#6f8c87', // neck sheen
  e: '#d9a070', // eye
  k: '#cdb592', // beak
  t: '#47465f', // tail
  f: '#a8747e', // feet
};

/** Rows from the top; the last row of a standing frame is where the feet are. */
export const PIGEON_FRAMES = {
  sit: [
    '................',
    '................',
    '................',
    '.........ooo....',
    '........ohhho...',
    '........ohhehkk.',
    '........onnho...',
    '...ooooobnnbo...',
    '..owwwwwbbbbbo..',
    '..owwlwwwbbbbo..',
    'oottwwlwwbbbo...',
    'ottttttbbbboo...',
    '.....ooofoofo...',
    '.......f..f.....',
  ],
  look: [
    '................',
    '................',
    '................',
    '........ooo.....',
    '.......ohhho....',
    '.....kkhehho....',
    '........ohnno...',
    '...ooooobnnbo...',
    '..owwwwwbbbbbo..',
    '..owwlwwwbbbbo..',
    'oottwwlwwbbbo...',
    'ottttttbbbboo...',
    '.....ooofoofo...',
    '.......f..f.....',
  ],
  peck: [
    '................',
    '................',
    '................',
    '................',
    '................',
    '................',
    '...ooooo........',
    '..owwwwwoo......',
    '.owwlwwwbbo.....',
    'ottwwlwbbbnoo...',
    'ottttwbbbnnhho..',
    '.oooobbbboohheo.',
    '.....ofoofoohhk.',
    '......f..f....k.',
  ],
  up: [
    '................',
    '.....oo.........',
    '....owwo........',
    '....owlwo.......',
    '.....owlwo......',
    '......owwwo.....',
    '......owwwwooo..',
    '.oooobbwwwbhhho.',
    'otttbbbbbbbnhehk',
    '.oottbbbbbbbooo.',
    '...ooooooooo....',
    '................',
    '................',
    '................',
  ],
  down: [
    '................',
    '................',
    '................',
    '................',
    '................',
    '................',
    '............ooo.',
    '.oooobbbbbbohhho',
    'otttbbwwwwbnhehk',
    '.oottbwwlwwoooo.',
    '...ooowwlwo.....',
    '......owwwo.....',
    '.......owo......',
    '........o.......',
  ],
};

function pigeon() {
  const frames = Object.entries(PIGEON_FRAMES);
  const img = new Img(PIGEON_WIDTH * frames.length, PIGEON_HEIGHT);
  frames.forEach(([name, rows], index) => {
    if (rows.length !== PIGEON_HEIGHT || rows.some(row => row.length !== PIGEON_WIDTH)) {
      throw new Error(`pigeon frame ${name} is not ${PIGEON_WIDTH}x${PIGEON_HEIGHT}`);
    }
    rows.forEach((row, y) => [...row].forEach((cell, x) => {
      if (cell !== '.') img.put(index * PIGEON_WIDTH + x, y, COLORS[cell]);
    }));
  });
  return img;
}

export function renderArenaLife() {
  return { 'pigeon.png': pigeon() };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = new URL('../../public/assets/station/pixel/', import.meta.url);
  mkdirSync(out, { recursive: true });
  for (const [name, img] of Object.entries(renderArenaLife())) writeFileSync(new URL(name, out), encodePng(img));
  console.log('arena life art written');
}
