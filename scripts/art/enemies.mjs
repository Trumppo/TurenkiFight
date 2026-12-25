// The wave mode's enemy types, drawn with the fighters' skeleton and poses.
// Original characters, CC0 (see LICENSE-ASSETS).
//
//   node scripts/art/enemies.mjs
//
// writes public/assets/enemies/<type>.png and .json (Aseprite JSON, array form).
// WARNING: this overwrites hand edits made to the PNGs.
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { encodePng } from './pixelkit.mjs';
import { buildSheet } from './fighters.mjs';
import { fighter } from './looks.mjs';

const by = (point, [x, y]) => [point[0] + x, point[1] + y];
const hand = (arm, delta, extra = {}) => ({ ...arm, hand: by(arm.hand, delta), ...extra });

// Lean sprinter: red mohawk, white headband, lime track suit.
const runner = fighter('runner', {
  coat: '#a6d81e', pants: '#2c3a1c', trim: '#f4f1e8', skin: '#e3ad8b', hair: '#c8342c', boot: '#e8473c', gear: '#c8342c',
}, {
  body: {
    legs: 1.08, torso: 0.86, arm: 0.98, width: 0.9, shoulder: 5, chest: 8, waist: 5.6, hips: 6.4,
    sleeve: [4.6, 3.6, 3.2], forearm: [3.2, 2.4], thigh: [5.6, 4, 2.8], hunch: 7, head: [3, 2], neck: 3,
  },
  legwear: 'shorts', footwear: 'sneakers', sleeveStripe: true, stripe: true,
  head: {
    hat: [0, 0, [
      '.....kk..kk..kk',
      '....kRRkkRRkkRRk',
      '....kRRRkRRRkRRRk',
      '.....kRRRRRRRRRRk',
      '......krRRRRRRRRk',
      '.......krrrrrrrk',
      '', '', '', '',
      '.kvvvvvvvvvvvvvvvvvk',
      '.kwwwwwwkkkkkkkkkkk',
      'kvk',
      'kwvk',
      '.kwk',
    ]],
    features: [],
    face: rows => rows.map(row => row.replace(/[hH]/g, 'S')),
  },
  torso({ line }, d) {
    line(...d.at(d.pose.chest, -7, 6), ...d.at(d.waist, 6, -2), d.L.ramp.white[3]);
    line(...d.at(d.pose.chest, -7, 4), ...d.at(d.waist, 6, -4), d.L.ramp.white[1]);
    line(...d.at(d.pose.pelvis, -6, 0), ...d.at(d.pose.pelvis, 6, 0), d.L.ramp.boot[2]);
  },
  motion: {
    // Low and coiled, fists out in front, never still.
    idle: (s, f) => {
      const b = [0, -3, -1, 0, -3, -1][f];
      return {
        ...s, chest: by(s.chest, [3, 3 + b]), neck: by(s.neck, [4, 4 + b]),
        near: hand(s.near, [6, 6 + b]), far: hand(s.far, [2, 4 + b], { fist: 'open' }),
      };
    },
  },
});

// Heavyset brawler: bald, red bandana, black beard, sleeveless brown leather.
const bruiser = fighter('bruiser', {
  coat: '#7a4a2a', pants: '#26303a', trim: '#e4dcd2', skin: '#b57654', hair: '#1c1620', boot: '#231c22',
  gear: '#c8342c', belt: '#c8922c',
}, {
  body: {
    legs: 0.92, torso: 1.12, arm: 1.12, width: 1.12, shoulder: 12, chest: 13.6, waist: 11, hips: 9.6, belly: 10,
    sleeve: [8.6, 7, 6], forearm: [7, 4.8], thigh: [9.6, 7.6, 6.4], hunch: 3, head: [1, 2], neck: 6,
  },
  legwear: 'trousers', footwear: 'boots', bareArms: true, wraps: true, fists: 'big',
  head: {
    hat: [0, 0, [
      '', '', '', '', '', '',
      '.......kkkkkkkkk',
      '.....kkllllllllskk',
      '....ksllllllllllssk',
      '...kRRRRRRRRRRRRRRRk',
      '...krrrrrrrrrrrrrrrk',
      'kRRk',
      '.kRrk',
      '..kk',
    ]],
    features: [
      [9, 15, [
        '....kkkkkkkk',
        '..kkhhhhhhhhk',
        '.khhhhkkkkhhhk',
        '.khhhhhhhhhhhk',
        '.kHhhhhhhhhhk',
        '..kHhhhhhhhk',
        '...kkHhhhkk',
        '.....kkkk',
      ]],
    ],
    face: rows => rows.map(row => row.replace(/[hH]/g, 'S')),
  },
  torso({ line, put }, d) {
    line(...d.at(d.pose.chest, 3, 10), ...d.at(d.waist, 5, -3), d.L.ramp.skin[1]);
    line(...d.at(d.pose.chest, 4, 10), ...d.at(d.waist, 6, -3), d.L.ramp.skin[2]);
    for (const rise of [3, -2, -7]) {
      const stud = d.at(d.pose.chest, -6, rise);
      put(Math.floor(stud[0]), Math.floor(stud[1]), '#ffd95c');
    }
    for (const lift of [0, 1, 2]) line(...d.at(d.pose.pelvis, -11, 1 + lift), ...d.at(d.pose.pelvis, 11, 1 + lift), d.L.ramp.belt[3 - lift]);
  },
  motion: {
    // Arms wide, as if clearing a doorway.
    idle: (s, f) => {
      const x = [0, 0, 1, 2, 1, 0][f];
      return { ...s, near: hand(s.near, [-10 - x, 12]), far: hand(s.far, [3 + x, 8], { fist: 'open' }) };
    },
  },
});

// The boss, THE FOREMAN: a welding helmet with a glowing visor and a lamp on
// top, an orange hi-vis vest with reflective bands and fists like sledges.
const boss = fighter('boss', {
  coat: '#3b4658', pants: '#2a2f3c', trim: '#f4efd8', skin: '#a8705a', hair: '#1c1620', boot: '#1d1a22',
  accent: '#ff7a14', gear: '#7d8a99', belt: '#4a3a30',
}, {
  body: {
    legs: 1.05, torso: 1.24, arm: 1.2, width: 1.22, shoulder: 13, chest: 16, waist: 12.6, hips: 11,
    sleeve: [10.4, 8.4, 7.4], forearm: [8.8, 6.2], thigh: [11, 9, 7.6], hunch: 2, head: [1, 1], neck: 7,
  },
  legwear: 'trousers', footwear: 'boots', fists: 'big',
  head: {
    hat: [0, -2, [
      '..........kkkkk',
      '.........kyvvyyk',
      '.........kyyyyyk',
      '......kkkkkkkkkkkkk',
      '....kkCCCCCCCCCCCCCkk',
      '...kBCCCCCCCCCCCCCCCCk',
      '..kBBBCCCCCCCCCCCCCCCk',
      '.kABBBBBBBBBBBBBBBBBBBk',
      '.kABBBBBBBBBBBBBBBBBBBk',
      '.kAABBBBBkkkkkkkkkkkkkkk',
      '.kAABBBBkrrrrrrrrrrrrrrk',
      '.kAABBBBkRRRRRRyyyyRRRRk',
      '.kAABBBBkRRRRRyyvvyRRRRk',
      '.kAABBBBkrrrrrrrrrrrrrrk',
      '.kAAABBBBkkkkkkkkkkkkkk',
      '.kAAABBBBBkCCkCCkCCkBk',
      '.kAAABBBBBkAAkAAkAAkBk',
      '.kAAAABBBBkCCkCCkCCkk',
      '..kAAAABBBBBBBBBBBBk',
      '...kAAAAAAAAAAAAAAk',
      '....kkkkkkkkkkkkkk',
    ]],
    features: [],
  },
  behind(d) {
    // Shoulder guards rising behind the helmet.
    d.part('accent', [d.cap(d.at(d.pose.chest, -13, 7), d.at(d.pose.chest, -9, 12), 7, 5)], { dim: 1 });
  },
  torso({ line }, d) {
    line(...d.at(d.waist, -9, -1), ...d.at(d.waist, 11, -1), d.L.ramp.belt[2]);
    line(...d.at(d.waist, -9, -2), ...d.at(d.waist, 11, -2), d.L.ramp.belt[1]);
  },
  front(d) {
    // The vest, over the chest and belly, with two reflective bands.
    d.part('accent', [
      d.cap(d.at(d.pose.chest, -6, 6), d.at(d.pose.chest, 7, 6), 8.4),
      d.cap(d.at(d.pose.chest, 0, 4), d.at(d.waist, 1, 1), 12.4, 10),
    ], {
      details: ({ line }) => {
        for (const rise of [1, -7]) {
          line(...d.at(d.pose.chest, -15, rise), ...d.at(d.pose.chest, 16, rise), d.L.ramp.white[3]);
          line(...d.at(d.pose.chest, -15, rise - 1), ...d.at(d.pose.chest, 16, rise - 1), '#ffd95c');
          line(...d.at(d.pose.chest, -15, rise - 2), ...d.at(d.pose.chest, 16, rise - 2), d.L.line.accent);
        }
        line(...d.at(d.pose.chest, 4, 10), ...d.at(d.waist, 4, -4), d.L.line.accent);
      },
    });
  },
  motion: {
    // Heaving shoulders, fists hanging low and wide.
    idle: (s, f) => {
      const b = [0, 0, -1, -2, -1, 0][f];
      return {
        ...s, chest: by(s.chest, [0, b]), neck: by(s.neck, [0, b]),
        near: hand(s.near, [-10, 14 + b]), far: hand(s.far, [-1, 14 + b]),
      };
    },
    walk: (s, f) => {
      const swing = Math.sin(f / 8 * Math.PI * 2) * 7;
      return { ...s, near: hand(s.near, [-8 + swing, 14]), far: hand(s.far, [-1 - swing, 13]) };
    },
  },
});

export const ENEMY_LOOKS = { runner, bruiser, boss };

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = new URL('../../public/assets/enemies/', import.meta.url);
  mkdirSync(out, { recursive: true });
  for (const [name, look] of Object.entries(ENEMY_LOOKS)) {
    const { sheet, json } = buildSheet(look);
    writeFileSync(new URL(`${name}.png`, out), encodePng(sheet));
    writeFileSync(new URL(`${name}.json`, out), JSON.stringify(json, null, 1) + '\n');
    console.log(`${name}.png ${sheet.width}x${sheet.height}, ${json.frames.length} frames`);
  }
}
