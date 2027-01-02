// Special move animations, one sheet per costume, posed with the fighters'
// skeleton. Original art, CC0 (see LICENSE-ASSETS).
//
//   node scripts/art/specials.mjs            all eight
//   node scripts/art/specials.mjs P3 P7      only those
//
// writes public/assets/specials/pN.png and pN.json (Aseprite JSON, array form)
// with one tag, `special`, whose frame durations add up to the move's startup,
// active and recovery ticks (`src/game/simulation/specials.ts`).
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Img, encodePng } from './pixelkit.mjs';
import { CELL, COLUMNS, LOOKS, PIVOT, handAnchor, pose, renderPose } from './fighters.mjs';

const INK = '#1a1022';
const WOOD = ['#5d3a22', '#a8703c', '#e0ab66'];
const LEATHER = ['#5a1f3a', '#a83c5c', '#e8708c'];
const METAL = ['#5b6678', '#aab6c8', '#f4f8ff'];

// ---------------------------------------------------------------- props
/** A shaded bar with a dark rim. */
function bar(img, [x0, y0], [x1, y1], width, [dark, mid, light]) {
  const steps = Math.ceil(Math.hypot(x1 - x0, y1 - y0));
  const draw = (radius, colour, shift) => {
    for (let i = 0; i <= steps; i++) {
      const cx = x0 + (x1 - x0) * i / steps, cy = y0 + (y1 - y0) * i / steps + shift;
      for (let y = Math.floor(cy - radius); y <= cy + radius; y++) {
        for (let x = Math.floor(cx - radius); x <= cx + radius; x++) {
          if ((x - cx) ** 2 + (y - cy) ** 2 <= radius * radius && x >= 0 && y >= 0 && x < img.width && y < img.height) {
            img.put(x, y, colour);
          }
        }
      }
    }
  };
  draw(width / 2 + 1, INK, 0);
  draw(width / 2, mid, 0);
  draw(Math.max(0.6, width / 2 - 1.2), light, -1);
  draw(0.6, dark, width / 2 - 1);
}

/** A filled, rimmed box. */
function box(img, x, y, w, h, [dark, mid, light]) {
  for (let j = -1; j <= h; j++) {
    for (let i = -1; i <= w; i++) {
      const px = Math.round(x + i), py = Math.round(y + j);
      if (px < 0 || py < 0 || px >= img.width || py >= img.height) continue;
      const rim = i < 0 || j < 0 || i === w || j === h;
      img.put(px, py, rim ? INK : j < 2 ? light : j > h - 3 ? dark : mid);
    }
  }
}

const toward = ([x, y], degrees, length) =>
  [x + Math.sin(degrees * Math.PI / 180) * length, y - Math.cos(degrees * Math.PI / 180) * length];

/** The walking stick, from the near fist; 0 degrees points up, 90 forward. */
const stick = degrees => ({ img }, { near }) => bar(img, toward(near, degrees + 180, 9), toward(near, degrees, 34), 4, WOOD);
/** The handbag swinging on its strap. */
const bag = degrees => ({ img }, { near }) => {
  const [x, y] = toward(near, degrees, 15);
  bar(img, near, [x, y], 1.6, LEATHER);
  box(img, x - 8, y - 6, 16, 12, LEATHER);
  box(img, x - 2, y - 3, 4, 3, ['#8a6a20', '#f0c040', '#fff2a0']);
};
const whistle = ({ img }, { near }) => {
  box(img, near[0] + 1, near[1] - 5, 8, 5, METAL);
  box(img, near[0] + 2, near[1] - 8, 3, 2, METAL);
};
/** The moped rider's round helmet, held out as a bumper: a lit dome with a dark visor band across the front. */
const helmet = ({ img }, { near, far }) => {
  const cx = Math.round(Math.max(near[0], far[0])), cy = Math.round((near[1] + far[1]) / 2) - 3, r = 6;
  const [dark, mid, light] = ['#2b5f9a', '#4c86c4', '#8fc0ea'];
  for (let y = cy - r - 1; y <= cy + r + 1; y++) for (let x = cx - r - 1; x <= cx + r + 1; x++) {
    const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
    if (d > r + 0.5) continue;
    if (d > r - 0.5) { img.put(x, y, INK); continue; }
    // Light from the upper left, shade toward the lower right rim.
    const lit = (cx - x) * 0.6 + (cy - y) * 0.8 > r * 0.4;
    img.put(x, y, d > r - 2 ? dark : lit ? light : mid);
  }
  // Dark visor band across the front of the dome.
  for (let x = cx + 1; x <= cx + r - 1; x++) for (const y of [cy, cy + 1]) img.put(x, y, '#1a1a24');
};

// ---------------------------------------------------------------- moves
/** [ticks, pose] per move. Ticks of a phase add up to the rule's. */
const stand = (extra = {}) => ({
  p: [79, 67], c: [81, 50], nh: [89, 54], fh: [108, 45], na: [62, 104], fa: [97, 104], ...extra,
});
const at = spec => pose(spec);
const repeat = (count, frames) => Array.from({ length: count }, (_, i) => frames[i % frames.length]);

const spinArms = [
  at({ p: [79, 68], c: [79, 50], ns: [68, 46], fs: [91, 46], nh: [40, 50], nb: -1, nfist: 'open', fh: [120, 44], ffist: 'open',
    na: [64, 104], fa: [94, 104], face: 'shout', tail: { phase: 0, lift: 2.8 }, beltSway: -5 }),
  at({ p: [79, 66], c: [80, 48], ns: [90, 44], fs: [70, 44], nh: [118, 54], nfist: 'open', fh: [42, 40], fb: -1, ffist: 'open',
    na: [74, 98], fa: [88, 104], face: 'shout', tail: { phase: 2, lift: 3 }, beltSway: 5 }),
];
const run = [
  { na: [52, 101], fa: [104, 104] },
  { na: [78, 104], fa: [86, 94] },
];

export const SPECIAL_ART = {
  // Takinpyörähdys: wind back, spin with the arms flung wide, settle.
  P1: [
    [8, at({ p: [78, 69], c: [75, 52], nh: [104, 52], fh: [66, 54], fb: -1, na: [60, 104], fa: [96, 104], tail: { phase: 0, lift: 0.2 }, beltSway: 4 })],
    [4, spinArms[0]], [4, spinArms[1]],
    [8, at({ p: [80, 70], c: [83, 53], nh: [58, 62], nb: -1, nfist: 'open', fh: [112, 60], ffist: 'open', na: [60, 104], fa: [100, 104], tail: { phase: 3, lift: 1.8 }, beltSway: -3 })],
    [10, at(stand({ tail: { phase: 4, lift: 0.5 } }))],
  ],
  // Pomppupotku: crouch, a long leap, a kick coming down, land.
  P2: [
    [8, at({ p: [78, 84], c: [84, 68], nh: [66, 80], fh: [110, 78], na: [62, 104], fa: [98, 104], tail: { phase: 0, lift: -0.3 } })],
    [12, at({ p: [80, 62], c: [83, 45], nh: [68, 30], nb: -1, fh: [108, 28], na: [70, 82], fa: [96, 80], nf: [0.8, 0.6], ff: [1, 0.3], face: 'shout', tail: { phase: 1, lift: 1.5 }, beltSway: -3 })],
    [18, at({ p: [76, 58], c: [63, 46], neck: [57, 37], nh: [44, 52], nb: -1, nfist: 'open', fh: [84, 30], fs: [70, 42], ns: [56, 44],
      na: [122, 92], fa: [70, 74], nf: [0.9, 0.1], ff: [0.3, 0.9], fk: -1, kickFront: true, face: 'shout', tail: { phase: 2.6, lift: 2.8 }, beltSway: -4 })],
    [14, at({ p: [80, 82], c: [86, 66], nh: [62, 80], fh: [112, 74], nfist: 'open', na: [58, 104], fa: [102, 104], tail: { phase: 3.9, lift: 0.6 }, beltSway: 2 })],
  ],
  // Maanjäristys: both fists high, then into the floor.
  P3: [
    [6, at({ p: [80, 69], c: [80, 51], ns: [70, 46], fs: [90, 46], nh: [66, 22], nb: -1, fh: [100, 20], na: [58, 104], fa: [102, 104], face: 'shout', tail: { phase: 0, lift: 0.3 } })],
    [10, at({ p: [80, 64], c: [80, 46], ns: [71, 41], fs: [89, 41], nh: [70, 13], nb: -1, fh: [94, 12], na: [62, 104], fa: [98, 104], face: 'shout', tail: { phase: 1, lift: 0.6 }, beltSway: 1 })],
    [3, at({ p: [78, 84], c: [92, 72], nh: [106, 101], fh: [120, 96], na: [52, 104], fa: [104, 104], face: 'shout', tail: { phase: 2, lift: 1.6 }, beltSway: 3 })],
    [13, at({ p: [78, 85], c: [91, 74], nh: [106, 101], fh: [119, 98], na: [52, 104], fa: [104, 104], face: 'shout', tail: { phase: 2.6, lift: 0.4 }, beltSway: 1 })],
    [11, at({ p: [79, 74], c: [84, 57], nh: [96, 66], fh: [112, 62], na: [58, 104], fa: [100, 104], tail: { phase: 3.6, lift: 0.3 } })],
  ],
  // Kepinheilautus: the stick drawn back over the shoulder, then a wide arc.
  P4: [
    [14, at({ p: [76, 69], c: [74, 51], ns: [68, 45], nh: [62, 40], nb: -1, fh: [106, 52], ffist: 'open', na: [58, 104], fa: [96, 104], tail: { phase: 0, lift: 0.4 }, beltSway: 2, prop: stick(-60) })],
    [3, at({ p: [83, 69], c: [87, 51], ns: [86, 45], nh: [104, 36], fh: [74, 54], fb: -1, na: [59, 104], fa: [104, 104], face: 'shout', tail: { phase: 1, lift: 1.6 }, beltSway: -2, prop: stick(65) })],
    [3, at({ p: [84, 70], c: [91, 55], ns: [92, 49], nh: [114, 60], fh: [72, 60], fb: -1, na: [59, 104], fa: [106, 104], face: 'shout', tail: { phase: 2, lift: 1.8 }, beltSway: -3, prop: stick(100) })],
    [12, at({ p: [82, 70], c: [88, 54], nh: [108, 68], fh: [76, 58], fb: -1, na: [59, 104], fa: [104, 104], tail: { phase: 3, lift: 0.8 }, prop: stick(125) })],
    [10, at(stand({ nh: [92, 58], prop: stick(160) }))],
  ],
  // Pillin vihellys: the whistle to the mouth, then the stop hand out.
  P5: [
    [10, at(stand({ nh: [95, 44], prop: whistle }))],
    [10, at({ p: [78, 67], c: [76, 49], neck: [75, 38], nh: [88, 35], fh: [106, 50], na: [62, 104], fa: [96, 104], tail: { phase: 1, lift: 0.2 }, prop: whistle })],
    [19, at({ p: [80, 68], c: [84, 51], neck: [86, 39], nh: [96, 36], fh: [122, 30], ffist: 'open', na: [58, 104], fa: [100, 104], face: 'shout', tail: { phase: 2, lift: 0.8 }, beltSway: -2, prop: whistle })],
  ],
  // Käsilaukkumylly: the bag windmilling while the vendor bustles forward.
  P6: [
    [8, at({ p: [77, 68], c: [75, 50], nh: [56, 50], nb: -1, fh: [104, 48], na: [60, 104], fa: [96, 104], tail: { phase: 0, lift: 0.4 }, beltSway: 2, prop: bag(250) })],
    ...repeat(10, [
      [3, { nh: [116, 52], prop: bag(90), step: 0 }],
      [3, { nh: [92, 24], prop: bag(0), step: 1 }],
      [3, { nh: [54, 48], prop: bag(270), step: 0 }],
      [3, { nh: [88, 72], prop: bag(140), step: 1 }],
    ]).map(([ticks, { step, ...arm }], i) => [ticks, at({
      p: [79, 67 + step], c: [82, 50 + step], fh: [108, 46], ffist: 'open', ...run[step], face: 'shout',
      tail: { phase: i, lift: 1.4 }, beltSway: step ? -3 : 3, ...arm,
    })]),
    [20, at(stand({ nh: [84, 66], face: 'hurt', prop: bag(170), beltSway: 2 }))],
  ],
  // Liukutaklaus: a step, a long slide feet first, up again.
  P7: [
    [8, at({ p: [78, 76], c: [89, 62], nh: [70, 66], fh: [112, 62], na: [52, 100], fa: [100, 104], tail: { phase: 0, lift: 1.4 }, beltSway: -3 })],
    [10, at({ p: [76, 94], c: [66, 79], neck: [62, 69], nh: [40, 90], nb: -1, nfist: 'open', fh: [88, 64], ffist: 'open', na: [124, 101], fa: [104, 101], nf: [0.7, -0.7], ff: [1, 0], face: 'shout', tail: { phase: 1, lift: 2.8 }, beltSway: 4 })],
    [8, at({ p: [76, 95], c: [67, 80], neck: [63, 70], nh: [42, 94], nb: -1, nfist: 'open', fh: [92, 68], ffist: 'open', na: [122, 101], fa: [102, 101], nf: [0.7, -0.7], ff: [1, 0], tail: { phase: 2, lift: 2.2 }, beltSway: 3 })],
    [12, at({ p: [79, 90], c: [76, 73], nh: [56, 98], nfist: 'open', fh: [98, 72], na: [106, 102], fa: [96, 100], face: 'hurt', tail: { phase: 3, lift: 1 }, beltSway: 1 })],
    [12, at({ p: [80, 76], c: [84, 60], nh: [94, 66], fh: [108, 58], na: [60, 104], fa: [98, 104], tail: { phase: 4, lift: 0.4 } })],
  ],
  // Ajopuskuri: lean back, then charge helmet first, brake.
  P8: [
    [14, at({ p: [74, 70], c: [68, 53], nh: [78, 62], fh: [92, 56], na: [56, 104], fa: [92, 101], tail: { phase: 0, lift: -0.2 }, beltSway: 3, prop: helmet })],
    ...repeat(6, [run[0], run[1]]).map((legs, i) => [5, at({
      p: [76, 72 + (i % 2)], c: [93, 60 + (i % 2)], nh: [116, 64], fh: [122, 56], ...legs, face: 'shout',
      tail: { phase: i, lift: 2.6 }, beltSway: -5, prop: helmet,
    })]),
    [24, at({ p: [76, 74], c: [72, 57], nh: [100, 64], fh: [108, 56], na: [68, 104], fa: [112, 104], face: 'hurt', tail: { phase: 3, lift: 1.6 }, beltSway: 2, prop: helmet })],
  ],
};

export function buildSpecialSheet(id) {
  const look = LOOKS[id], moves = SPECIAL_ART[id];
  const sheet = new Img(Math.min(COLUMNS, moves.length) * CELL.w, Math.ceil(moves.length / COLUMNS) * CELL.h);
  const frames = moves.map(([ticks, spec], column) => {
    const x = column % COLUMNS * CELL.w, y = Math.floor(column / COLUMNS) * CELL.h;
    sheet.blit(renderPose(spec, look), x, y);
    return {
      filename: `${id.toLowerCase()} (special) ${column}`,
      frame: { x, y, w: CELL.w, h: CELL.h },
      rotated: false, trimmed: false,
      spriteSourceSize: { x: 0, y: 0, w: CELL.w, h: CELL.h },
      sourceSize: { w: CELL.w, h: CELL.h },
      duration: ticks * 1000 / 60,
      hand: handAnchor(spec, 'idle', column, look),
    };
  });
  const json = {
    frames,
    meta: {
      app: 'TurenkiFight scripts/art/specials.mjs',
      version: '1.0',
      image: `${id.toLowerCase()}.png`,
      format: 'RGBA8888',
      size: { w: sheet.width, h: sheet.height },
      scale: '1',
      frameTags: [{ name: 'special', from: 0, to: frames.length - 1, direction: 'forward' }],
      slices: [{ name: 'pivot', color: '#0000ffff', keys: [{ frame: 0, bounds: { x: PIVOT.x, y: PIVOT.y, w: 1, h: 1 } }] }],
    },
  };
  return { sheet, json };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = new URL('../../public/assets/specials/', import.meta.url);
  mkdirSync(out, { recursive: true });
  for (const id of process.argv.length > 2 ? process.argv.slice(2) : Object.keys(SPECIAL_ART)) {
    const { sheet, json } = buildSpecialSheet(id);
    const name = id.toLowerCase();
    writeFileSync(new URL(`${name}.png`, out), encodePng(sheet));
    writeFileSync(new URL(`${name}.json`, out), JSON.stringify(json, null, 1) + '\n');
    console.log(`${name}.png ${sheet.width}x${sheet.height}, ${json.frames.length} frames`);
  }
}
