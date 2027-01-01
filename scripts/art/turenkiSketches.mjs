// Turenki fighter SKETCHES (TURENKI-FIGHTER-SKETCHES): three invented fighters
// drawn with the fighter pipeline, for review only. They are deliberately NOT in
// LOOKS (looks.mjs) and nothing here writes public/assets, so the game never
// loads them. Original characters; no real people, no logos. CC0 like the rest.
//
//   node scripts/art/turenkiSketches.mjs <outDir>
//
// writes sheet-1x.png, sheet-4x.png and manifest.json into <outDir>. Rows: P1 and
// P2 (existing, for scale), then S1 to S3. Columns: idle, walk, one punch frame.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Img, encodePng } from './pixelkit.mjs';
import { fighter } from './looks.mjs';
import { LOOKS, buildSheet, CELL } from './fighters.mjs';

// Hat rows are in head-row coordinates: the face starts at head row 10, eyes at 12.

// S1 SOKERI: sugar-factory shift worker, 1960s workwear. Tan smock, slate cap, boots.
const SOKERI_CAP = [
  '.......kkkkkkkkkk',
  '.....kkBBBBBBBBBBkk',
  '....kBBCCCCCCCCCCBk',
  '...kBCCCCCCCCCCCCBBk',
  '...kBCCCCCCCCCCCCBBBk',
  '..kBBBBBBBBBBBBBBBBBk',
  '..kBBBBBBBBBBBBBBBBBBk',
  '.kkkkkkkkkkkkkkkkkkkkkk',
  '.kAAAAAAAAAAAAAAAAAAAAAAAk',
  '..kkkkkkkkkkkkkkkkkkkkkkkkk',
];
const S1 = fighter('S1', {
  coat: '#a88c5e', pants: '#4b5868', trim: '#efe7d4', skin: '#c98e6a', hair: '#5a3b2a', boot: '#3b2f28',
  accent: '#6e4d2c', gear: '#4f6a86', belt: '#2e2620', extra: '#efe7d4',
}, {
  body: {
    legs: 0.96, torso: 1.04, arm: 1.08, width: 1.04, shoulder: 8.4, chest: 10.6, waist: 9.6, hips: 9.6, belly: 5,
    sleeve: [6.4, 5.2, 5], forearm: [4.4, 3.2], thigh: [7, 5.4, 4.2], hunch: 2, head: [0, 1], neck: 3.6,
  },
  legwear: 'trousers', footwear: 'boots',
  coat: { bottom: 22, flare: 0.5 },
  head: { hat: [0, 0, SOKERI_CAP], features: [] },
  torso({ line }, d) {
    // Pale neckerchief and a workwear seam down the smock front.
    line(...d.at(d.pose.chest, -5, 10), ...d.at(d.pose.chest, 5, 10), d.L.ramp.white[3]);
    line(...d.at(d.pose.chest, 1, 9), ...d.at(d.waist, 2, -2), d.L.line.gi);
    line(...d.at(d.waist, -7, 1), ...d.at(d.waist, 7, 1), d.L.ramp.belt[2]);
  },
  front(d) {
    // A patch pocket on the chest.
    d.part('accent', [d.cap(d.at(d.pose.chest, 3, 3), d.at(d.pose.chest, 6, -2), 3.2, 2.8)]);
  },
  motion: {
    idle: s => ({ ...s, near: { ...s.near, hand: [s.near.hand[0] - 3, s.near.hand[1] + 10] }, far: { ...s.far, hand: [s.far.hand[0] - 4, s.far.hand[1] + 9] } }),
    walk: (s, f) => {
      const swing = Math.sin(f / 8 * Math.PI * 2) * 4;
      return { ...s, near: { ...s.near, hand: [s.near.hand[0] - 3 + swing, s.near.hand[1] + 10] }, far: { ...s.far, hand: [s.far.hand[0] - 4 - swing, s.far.hand[1] + 9] } };
    },
  },
});

// S2 MOPED YOUTH: pink windbreaker, dyed blue spiky hair, white sneakers, arms at the bars.
const MOPED_HAIR = [
  '...........k.k.k.',
  '.........kkJkJkJk',
  '.......kkJjJJjJjJk',
  '.....kkJjJjJjJJjJk',
  '....kJjjJjJJjjJJjJk',
  '...kHjjjJjjJjjjjJJk',
  '..kHHjjjjjjjjjjjjJk',
  '..kHHHHHHHHHHHHHHk',
  '...kkkkkkkkkkkkkk',
];
const S2 = fighter('S2', {
  coat: '#e0559c', pants: '#1f2233', trim: '#f6f2ea', skin: '#e9b48e', hair: '#3d6fd0', boot: '#f4f1e8',
  accent: '#1f2233', gear: '#e0559c', belt: '#1f2233', extra: '#f6f2ea',
}, {
  body: {
    legs: 1.06, torso: 0.98, arm: 1, width: 0.96, shoulder: 7.6, chest: 10, waist: 7.4, hips: 7.6,
    sleeve: [6.2, 5, 4.6], forearm: [4, 2.8], thigh: [6.6, 4.8, 3.4], hunch: 4, head: [2, 1], neck: 3.4,
  },
  legwear: 'trousers', footwear: 'sneakers',
  head: { hat: [-1, 0, MOPED_HAIR], features: [] },
  torso({ line }, d) {
    for (const shift of [0, 1]) line(...d.at(d.pose.chest, -9, 4 + shift), ...d.at(d.pose.chest, 10, 4 + shift), d.L.ramp.white[3 - shift]);
    line(...d.at(d.pose.chest, 3, 9), ...d.at(d.waist, 3, -4), d.L.ramp.gi[0]);
  },
  motion: {
    // Hands forward on the handlebars, weight over the front wheel.
    idle: s => ({ ...s, near: { ...s.near, hand: [s.near.hand[0] + 14, s.near.hand[1] - 6] }, far: { ...s.far, hand: [s.far.hand[0] + 12, s.far.hand[1] - 6] } }),
    walk: (s, f) => {
      const bob = Math.sin(f / 8 * Math.PI * 2) * 2;
      return { ...s, near: { ...s.near, hand: [s.near.hand[0] + 12, s.near.hand[1] - 5 + bob] }, far: { ...s.far, hand: [s.far.hand[0] + 10, s.far.hand[1] - 5 - bob] } };
    },
  },
});

// S3 SAUNAMIES: a towel turban and a light bathrobe, sandals on the way back from the sauna.
const TURBAN = [
  '........kkkkkk',
  '......kkCCCCCCkk',
  '.....kCCBBBBBBCCk',
  '....kCCBBBBBBBBCCk',
  '...kCBBBBBBBBBBBCk',
  '...kCBBBBBBBBBBBBCk',
  '..kkkkkkkkkkkkkkkkkk',
  '..kCCBBBBBBBBBBBBBBBCk',
  '..kkkkkkkkkkkkkkkkkkkk',
];
const S3 = fighter('S3', {
  coat: '#d7dde4', pants: '#c9d1d8', trim: '#b6c0ca', skin: '#e2a98a', hair: '#9a8f82', boot: '#5aa0d8',
  accent: '#b6c0ca', gear: '#5aa0d8', belt: '#8fa0b0', extra: '#5aa0d8',
}, {
  body: {
    legs: 0.9, torso: 1.08, arm: 1, width: 1.06, shoulder: 8.4, chest: 11.4, waist: 10.4, hips: 10.8, belly: 6,
    sleeve: [6.6, 5.6, 5.2], forearm: [4.6, 3.4], thigh: [7.6, 6.2, 5.6], hunch: 0, head: [0, 0], neck: 3.6,
  },
  legwear: 'trousers', footwear: 'slippers',
  coat: { bottom: 24, flare: 1.1 },
  head: { hat: [-1, 1, TURBAN], features: [] },
  torso({ line }, d) {
    // Bathrobe V-neck and a tie belt.
    line(...d.at(d.pose.chest, -6, 8), ...d.at(d.waist, 0, 0), d.L.ramp.white[3]);
    line(...d.at(d.pose.chest, 6, 8), ...d.at(d.waist, 0, 0), d.L.ramp.white[3]);
    line(...d.at(d.waist, -10, 1), ...d.at(d.waist, 10, 1), d.L.ramp.belt[2]);
  },
  front(d) {
    // A towel draped over the shoulder.
    d.part('extra', [d.cap(d.at(d.pose.chest, -8, 6), d.at(d.waist, -9, -2), 3.6, 3.2)]);
  },
  motion: {
    idle: s => ({ ...s, near: { ...s.near, hand: [s.near.hand[0] - 4, s.near.hand[1] + 12] }, far: { ...s.far, hand: [s.far.hand[0] - 2, s.far.hand[1] + 12] } }),
    walk: (s, f) => {
      const swing = Math.sin(f / 8 * Math.PI * 2) * 3;
      return { ...s, near: { ...s.near, hand: [s.near.hand[0] - 3 + swing, s.near.hand[1] + 12] }, far: { ...s.far, hand: [s.far.hand[0] - 3 - swing, s.far.hand[1] + 12] } };
    },
  },
});

export const NAMES = {
  P1: 'existing: red coat',
  P2: 'existing: blue jacket',
  S1: 'sketch: Sokeri, sugar-factory shift worker',
  S2: 'sketch: moped youth',
  S3: 'sketch: sauna regular',
};
export const ROWS = [LOOKS.P1, LOOKS.P2, S1, S2, S3];
export const COLS = ['idle', 'walk', 'punch'];
/** The frame shown per column: idle 0, walk 2 (mid-stride), punch 1 (full extension). */
const PICK = { idle: 0, walk: 2, punch: 1 };
const CROP = { x: 20, w: 120 };
const GAP = 4, SPLIT = 8, BG = '#6d8999';

function frameOf(look, tag) {
  const { sheet, json } = buildSheet(look);
  const name = `${look.id.toLowerCase()} (${tag}) ${PICK[tag]}`;
  const frame = json.frames.find(f => f.filename === name);
  if (!frame) throw new Error(`missing frame ${name}`);
  return sheet.crop(frame.frame.x + CROP.x, frame.frame.y, CROP.w, CELL.h);
}

/** Rows of fighters by columns of poses, on the sky colour from the style guide. */
export function comparisonSheet(rows = ROWS) {
  const cellW = CROP.w, cellH = CELL.h;
  const width = COLS.length * cellW + (COLS.length - 1) * GAP;
  const height = rows.length * cellH + (rows.length - 1) * GAP + SPLIT;
  const out = new Img(width, height);
  out.rect(0, 0, width, height, BG);
  rows.forEach((look, r) => {
    const y = r * (cellH + GAP) + (r >= 2 ? SPLIT : 0);
    COLS.forEach((tag, c) => out.blit(frameOf(look, tag), c * (cellW + GAP), y));
  });
  return out;
}

/** Nearest-neighbour enlargement: every texel becomes a k by k block. */
export function scaled(img, k) {
  const out = new Img(img.width * k, img.height * k);
  out.blit(img, 0, 0, k);
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2];
  if (!dir) {
    console.error('usage: node scripts/art/turenkiSketches.mjs <outDir>');
    process.exit(1);
  }
  mkdirSync(dir, { recursive: true });
  const one = comparisonSheet();
  writeFileSync(join(dir, 'sheet-1x.png'), encodePng(one));
  writeFileSync(join(dir, 'sheet-4x.png'), encodePng(scaled(one, 4)));
  const manifest = {
    rows: ROWS.map(look => ({ id: look.id, name: NAMES[look.id] })),
    columns: COLS.map(tag => ({ tag, frame: PICK[tag] })),
    cell: { w: CROP.w, h: CELL.h },
    scales: [1, 4],
  };
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 1) + '\n');
  console.log(`wrote ${one.width}x${one.height} sheet (1x and 4x) to ${dir}`);
}
