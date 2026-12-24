// The eight fighters: one posed 2D skeleton, dressed and sized per look
// (looks.mjs). Original art, CC0 (see LICENSE-ASSETS).
//
// Body parts are shaded like volumes, quantised to a small palette and
// outlined; heads and fists are hand-placed pixel maps.
//
//   node scripts/art/fighters.mjs            all eight
//   node scripts/art/fighters.mjs P3 P7      only those
//
// writes public/assets/fighters/pN.png and pN.json (Aseprite JSON, array form).
// WARNING: this overwrites hand edits made to the PNGs.
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Img, encodePng } from './pixelkit.mjs';
import { LOOKS } from './looks.mjs';

export { LOOKS };
export const CELL = { w: 160, h: 112 };
export const PIVOT = { x: 80, y: 108 };
/** Frames per sheet row: keeps a sheet under 2048 px both ways. */
export const COLUMNS = 8;
const INK = '#1a1022';

// The look being drawn. Set by `wear` before any drawing or anchor maths.
let L, RAMP, LINE;
function wear(look) {
  L = look;
  RAMP = look.ramp;
  LINE = look.line;
}
const thick = r => r * L.bulk;
// ---------------------------------------------------------------- volumes
const LIGHT = (() => { const v = [0.5, -0.66, 0.56]; const n = Math.hypot(...v); return v.map(c => c / n); })();

// Thick looks press against the floor instead of running out of the cell. The
// pilot's own proportions are left alone, so its approved frames do not change.
const FLOOR = 110.5;
const grounded = (p, r) => (L.bulk > 1 && p[1] + r > FLOOR ? [p[0], FLOOR - r] : p);
const cap = (a, b, ra, rb = ra) => ({ a: grounded(a, ra), b: grounded(b, rb), ra, rb });

/** Highest point of the capsule union at (x, y): its surface normal, or null outside. */
function surface(caps, x, y) {
  let best = null;
  for (const { a, b, ra, rb } of caps) {
    const dx = b[0] - a[0], dy = b[1] - a[1], len = dx * dx + dy * dy;
    const t = len ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / len)) : 0;
    const cx = a[0] + dx * t, cy = a[1] + dy * t, r = ra + (rb - ra) * t;
    const d2 = (x - cx) ** 2 + (y - cy) ** 2;
    if (d2 > r * r) continue;
    const h = Math.sqrt(r * r - d2);
    if (!best || h > best.h) best = { h, n: [(x - cx) / r, (y - cy) / r, h / r] };
  }
  return best;
}

/** Paint one body part; a dark rim separates it from whatever it overlaps. */
function part(img, material, caps, { dim = 0, details } = {}) {
  const mask = new Map();
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
    const s = surface(caps, x + 0.5, y + 0.5);
    if (!s) continue;
    const i = s.n[0] * LIGHT[0] + s.n[1] * LIGHT[1] + s.n[2] * LIGHT[2];
    const tone = i < 0.16 ? 0 : i < 0.55 ? 1 : i < 0.9 ? 2 : 3;
    mask.set(y * img.width + x, Math.max(0, tone - dim));
  }
  const rim = new Set();
  for (const key of mask.keys()) {
    const x = key % img.width, y = (key - x) / img.width;
    for (const [ox, oy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const k = (y + oy) * img.width + x + ox;
      if (!mask.has(k) && img.alpha(x + ox, y + oy)) rim.add(k);
    }
  }
  for (const k of rim) img.put(k % img.width, Math.floor(k / img.width), LINE[material]);
  for (const [k, tone] of mask) img.put(k % img.width, Math.floor(k / img.width), RAMP[material][tone]);
  const has = (x, y) => mask.has(Math.floor(y) * img.width + Math.floor(x));
  details?.({
    has,
    put: (x, y, color) => { if (has(x, y)) img.put(x, y, color); },
    line: (x0, y0, x1, y1, color) => {
      const steps = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))));
      for (let i = 0; i <= steps; i++) {
        const x = Math.round(x0 + (x1 - x0) * i / steps), y = Math.round(y0 + (y1 - y0) * i / steps);
        if (has(x, y)) img.put(x, y, color);
      }
    },
  });
}

// ---------------------------------------------------------------- pixel maps
// Facing right. The neck joint sits under column 11, row 20.
const HEAD_TOP = [
  '.........kk.kk........',
  '.....kk.kjJkjJk.kk....',
  '....kHJkjjJJjJJkjJk...',
  '....kHHjjjjJJJJJJjk...',
  '..kkhHHHjjjjjJJJJjkk..',
  '.kHHhHHHHHjjjjjjjjHjk.',
  '..khhhHHHHHHHjjjHHHHk.',
  '.kvvvvvvvvvvvvvvvvvvk.',
  '.kwwwwwwwwwwwwwwwwwwk.',
  '.kWWWWWWWwwwwwwwwwwWk.',
];
const HEAD_FACE = {
  normal: [
    '.khhhhHhkssssllllsk...',
    '.khhhhHksssppppspppk..',
    '.khhhhkdSsssleppsepk..',
    '..khhhkSdSsssssssllk..',
    '...khhkSSssssssssllkk.',
    '....kkkSsssssssssSSk..',
    '......kSSssssmmmmsk...',
    '......kSSsssssssssk...',
    '.......kSSSsssssSk....',
    '........kkSSSSSkk.....',
    '..........kkkkk.......',
  ],
  shout: [
    '.khhhhHhkssssllllsk...',
    '.khhhhHksssppppsppkk..',
    '.khhhhkdSsssleppsepk..',
    '..khhhkSdSsssssssllk..',
    '...khhkSSssssssssllkk.',
    '....kkkSsssssmmmmmSk..',
    '......kSSssssmttmmk...',
    '......kSSssssmmmmsk...',
    '.......kSSSsssssSk....',
    '........kkSSSSSkk.....',
    '..........kkkkk.......',
  ],
  hurt: [
    '.khhhhHhkssssllllsk...',
    '.khhhhHkssssppsspsk...',
    '.khhhhkdSssppsspppk...',
    '..khhhkSdSsssssssllk..',
    '...khhkSSsssssssssSkk.',
    '....kkkSsssssmmmmsSk..',
    '......kSSsssmtttmsk...',
    '......kSSsssssmmssk...',
    '.......kSSSsssssSk....',
    '........kkSSSSSkk.....',
    '..........kkkkk.......',
  ],
  out: [
    '.khhhhHhkssssllllsk...',
    '.khhhhHksssssssssssk..',
    '.khhhhkdSsspsppspspk..',
    '..khhhkSdSsspsssspsk..',
    '...khhkSSsspspsspspkk.',
    '....kkkSsssssssssSSk..',
    '......kSSsssssmmmsk...',
    '......kSSssssmmssssk..',
    '.......kSSSsssssSk....',
    '........kkSSSSSkk.....',
    '..........kkkkk.......',
  ],
};

const FIST = {
  guard: [
    '..kkkkkk..',
    '.klllllsk.',
    'klsssksssk',
    'klsssksSsk',
    'kssssskkSk',
    'kssSssssSk',
    'kSSSSsssSk',
    '.kSSSSSSk.',
    '..kkkkkk..',
  ],
  punch: [
    '..kkkkkkk..',
    '.kllllllsk.',
    'kllssssksSk',
    'klsssssksSk',
    'kssssssksSk',
    'ksssssskSSk',
    'kSsssssksSk',
    'kSSSSSSSSk.',
    '.kkkkkkkk..',
  ],
  open: [
    '...kk.....',
    '..klskkk..',
    '..klsklsk.',
    '.kklsklsk.',
    'klkssssssk',
    'kssssssSk.',
    '.kSssSSk..',
    '..kkkkk...',
  ],
};

function stamp(img, rows, x, y, { turn = 0, dim = false } = {}) {
  let map = rows.map(r => r.split(''));
  const width = Math.max(...map.map(r => r.length));
  map = map.map(r => [...r, ...Array(width - r.length).fill('.')]);
  // One turn = 90 degrees counter-clockwise: lossless, so no smeared pixels.
  for (let i = 0; i < turn; i++) map = map[0].map((_, c) => map.map(r => r[width - 1 - c]));
  map.forEach((r, j) => r.forEach((ch, i) => {
    if (ch === '.') return;
    let color = L.palette[ch];
    if (dim && ch === 'l') color = L.palette.s;
    else if (dim && ch === 's') color = L.palette.S;
    else if (dim && ch === 'S') color = L.palette.d;
    img.put(x + i, y + j, color);
  }));
}

// ---------------------------------------------------------------- skeleton
const add = (p, x, y) => [p[0] + x, p[1] + y];

/** Two-bone IK. `bend` picks the side the middle joint folds to. */
function ik(root, target, a, b, bend) {
  const dx = target[0] - root[0], dy = target[1] - root[1];
  const reach = Math.hypot(dx, dy) || 1;
  const d = Math.max(Math.abs(a - b) + 0.1, Math.min(a + b - 0.01, reach));
  const base = Math.atan2(dy, dx);
  const theta = base + bend * Math.acos((a * a + d * d - b * b) / (2 * a * d));
  return {
    mid: [root[0] + Math.cos(theta) * a, root[1] + Math.sin(theta) * a],
    end: [root[0] + Math.cos(base) * d, root[1] + Math.sin(base) * d],
  };
}

const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const unit = (a, b) => { const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / d, (b[1] - a[1]) / d]; };

const ARM = [15, 14];
const LEG = [22, 21];
const reachOf = lengths => lengths.map(v => v * L.sy);

function solveArm(spec) {
  const { mid: elbow, end: wrist } = ik(spec.shoulder, spec.hand, ...reachOf(ARM), spec.bend ?? 1);
  const [ux, uy] = unit(elbow, wrist);
  return { elbow, wrist, ux, uy, fist: [wrist[0] + ux * 3.5, wrist[1] + uy * 3.5] };
}

function solveLeg(pose, side) {
  const spec = pose[side === 'near' ? 'nearLeg' : 'farLeg'];
  const hip = add(pose.pelvis, side === 'near' ? -4 : 4, 1);
  const { mid: knee, end: ankle } = ik(hip, spec.ankle, ...reachOf(LEG), spec.bend ?? -1);
  return { spec, hip, knee, ankle };
}

function drawArm(img, pose, side) {
  const spec = pose[side], dim = side === 'far' ? 1 : 0;
  const { elbow, wrist, ux, uy, fist } = solveArm(spec);
  const cuff = lerp(elbow, wrist, 0.28);
  part(img, 'skin', [cap(lerp(elbow, wrist, 0.1), wrist, thick(4.4), thick(3.1))], { dim });
  if (L.sleeves) {
    part(img, 'gi', [cap(spec.shoulder, elbow, thick(6.4), thick(5.2)), cap(elbow, cuff, thick(5.2), thick(4.8))], {
      dim,
      details: ({ line }) => {
        // Cuff trim and the fold inside the elbow.
        const wide = thick(6);
        line(cuff[0] - uy * wide, cuff[1] + ux * wide, cuff[0] + uy * wide, cuff[1] - ux * wide, RAMP.white[dim ? 1 : 2]);
        line(elbow[0] - 1, elbow[1] - 2, elbow[0] + 2, elbow[1] + 1, LINE.gi);
      },
    });
  } else {
    // Bare upper arm under the vest, with the muscle picked out.
    part(img, 'skin', [cap(spec.shoulder, elbow, thick(6), thick(4.6)), cap(lerp(spec.shoulder, elbow, 0.35), lerp(spec.shoulder, elbow, 0.55), thick(6.2)),
      cap(elbow, cuff, thick(4.6), thick(4.2))], { dim, details: ({ line }) => line(elbow[0] - 2, elbow[1] - 2, elbow[0] + 2, elbow[1] + 1, LINE.skin) });
  }
  const wrap = lerp(elbow, wrist, 0.76);
  if (L.wraps) part(img, 'white', [cap(wrap, wrist, 3.5, 3.3)], { dim });
  if (L.gloves) {
    part(img, 'white', [cap(wrap, wrist, thick(3.3))], { dim });
    part(img, 'gi', [cap([wrist[0] + ux * 1.5, wrist[1] + uy * 1.5], [wrist[0] + ux * 5, wrist[1] + uy * 5], 5.6, 6.4)], {
      dim: spec.fist === 'open' ? dim + 1 : dim,
      details: ({ line }) => line(fist[0] - uy * 5 - ux, fist[1] + ux * 5 - uy, fist[0] - ux * 3, fist[1] - uy * 3, LINE.gi),
    });
    return;
  }
  const map = FIST[spec.fist ?? 'guard'];
  stamp(img, map, Math.round(fist[0] - map[0].length / 2), Math.round(fist[1] - map.length / 2), { dim: !!dim });
}

function drawLeg(img, pose, side) {
  const dim = side === 'far' ? 1 : 0;
  const { spec, hip, knee, ankle } = solveLeg(pose, side);
  const [fx, fy] = spec.foot ?? [1, 0];
  const n = Math.hypot(fx, fy);
  const toe = add(ankle, fx / n * 10, fy / n * 10 + 1.5);
  const hem = lerp(knee, ankle, 0.82);
  if (L.shoes) {
    part(img, 'boot', [cap(add(ankle, 0, -1), add(lerp(ankle, toe, 0.55), 0, 0.5), 4.6, 4.2), cap(lerp(ankle, toe, 0.55), toe, 4, 3)], {
      dim,
      details: ({ line }) => line(ankle[0] - 2, ankle[1] + 3, toe[0], toe[1] + 2, RAMP.white[1]),
    });
  } else {
    part(img, 'skin', [cap(add(ankle, 0, 1), add(lerp(ankle, toe, 0.55), 0, 0.5), 4, 3.6), cap(lerp(ankle, toe, 0.55), toe, 3.4, 2.5)], {
      dim,
      details: ({ put }) => { put(toe[0] - 2, toe[1], LINE.skin); },
    });
  }
  if (L.wraps) part(img, 'white', [cap(lerp(knee, ankle, 0.76), ankle, 3.5, 3.1)], { dim });
  part(img, 'pants', [cap(hip, knee, thick(8.2), thick(6.4)), cap(knee, hem, thick(6.2), thick(5.6))], {
    dim,
    details: ({ line }) => {
      const [ux, uy] = unit(knee, hem);
      // Creases behind the knee and above the hem sell the loose cloth.
      line(knee[0] - 3, knee[1] - 3, knee[0] + 2, knee[1] + 1, RAMP.pants[0]);
      line(knee[0] + ux * 7 - 3, knee[1] + uy * 7 - 1, knee[0] + ux * 9 + 2, knee[1] + uy * 9, RAMP.pants[0]);
      line(hem[0] - uy * 6 - ux * 2, hem[1] + ux * 6 - uy * 2, hem[0] + uy * 6 - ux * 2, hem[1] - ux * 6 - uy * 2, RAMP.pants[0]);
      // Track trousers carry a side stripe.
      if (L.stripe) {
        line(hip[0], hip[1] + 3, knee[0], knee[1], RAMP.white[dim ? 1 : 2]);
        line(knee[0], knee[1], hem[0], hem[1], RAMP.white[dim ? 1 : 2]);
      }
    },
  });
}

/** Torso frame: `up` runs from the pelvis to the chest, so leaning turns the details too. */
function torsoFrame(pose) {
  const up = unit(pose.pelvis, pose.chest), right = [-up[1], up[0]];
  const waist = lerp(pose.pelvis, pose.chest, 0.3);
  const at = (base, side, rise) => [base[0] + right[0] * side * L.bulk + up[0] * rise, base[1] + right[1] * side * L.bulk + up[1] * rise];
  return { up, right, waist, at };
}

/** Fills the triangle a-b-c of an already painted part. */
function triangle(img, has, put, a, b, c, color) {
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
    if (!has(x, y)) continue;
    const inside = (p, q) => (q[0] - p[0]) * (y + 0.5 - p[1]) - (q[1] - p[1]) * (x + 0.5 - p[0]);
    const d1 = inside(a, b), d2 = inside(b, c), d3 = inside(c, a);
    if ((d1 >= 0 && d2 >= 0 && d3 >= 0) || (d1 <= 0 && d2 <= 0 && d3 <= 0)) put(x, y, color(d3));
  }
}

/** What each costume paints on its torso. */
const TORSO = {
  gi(img, { put, line, has }, { at, waist }, pose) {
    const throat = at(pose.chest, 3, 9), point = at(waist, 4, 3);
    const left = at(pose.chest, -3, 9), right = at(pose.chest, 8, 8);
    // Open collar: bare chest, then the two cream lapels of the gi.
    triangle(img, has, put, left, right, point, d3 => RAMP.skin[d3 * d3 < 90 ? 1 : 2]);
    const mid = lerp(left, right, 0.5);
    const chestMid = lerp(mid, point, 0.45);
    line(mid[0], mid[1] + 2, chestMid[0], chestMid[1], RAMP.skin[1]);
    for (const [from, color] of [[left, RAMP.white[2]], [right, RAMP.white[3]]]) {
      line(from[0], from[1], point[0], point[1], color);
      line(from[0] + 1, from[1], point[0] + 1, point[1], RAMP.white[1]);
      line(from[0] - 1, from[1], point[0] - 1, point[1], LINE.gi);
    }
    // Skirt split and side fold.
    line(point[0], point[1], at(pose.pelvis, 1, -9)[0], at(pose.pelvis, 1, -9)[1], LINE.gi);
    line(...at(pose.chest, -8, -3), ...at(waist, -4, 3), RAMP.gi[0]);
  },
  jacket(img, { line }, { at, waist }, pose) {
    // Yellow diagonal across the chest, a zip and a stand-up collar.
    for (const [rise, color] of [[0, RAMP.white[3]], [-1, RAMP.white[2]], [-2, RAMP.white[2]], [-3, RAMP.white[1]]]) {
      line(...at(pose.chest, -9, rise - 4), ...at(pose.chest, 10, rise + 6), color);
    }
    line(...at(pose.chest, 3, 9), ...at(waist, 3, -4), RAMP.gi[3]);
    line(...at(pose.chest, 2, 9), ...at(waist, 2, -4), LINE.gi);
    line(...at(pose.chest, -3, 10), ...at(pose.chest, 7, 10), RAMP.white[2]);
    line(...at(waist, -8, -2), ...at(waist, 9, -2), RAMP.gi[0]);
  },
  vest(img, { put, line, has }, { at, waist }, pose) {
    triangle(img, has, put, at(pose.chest, -2, 10), at(pose.chest, 8, 10), at(waist, 3, 2), () => RAMP.white[2]);
    line(...at(pose.chest, -2, 9), ...at(waist, 3, 2), RAMP.white[1]);
    line(...at(pose.chest, 8, 9), ...at(waist, 3, 2), RAMP.white[3]);
    line(...at(pose.chest, -7, 7), ...at(waist, -6, 0), RAMP.gi[3]);
    line(...at(pose.chest, -10, 4), ...at(waist, -9, 1), RAMP.gi[0]);
    // Cream piping round the armhole and the hem keeps the vest apart from bare skin.
    line(...at(pose.chest, -5, 9), ...at(pose.chest, -9, 1), RAMP.white[2]);
    line(...at(pose.chest, -9, 1), ...at(pose.chest, -6, -4), RAMP.white[1]);
    line(...at(pose.pelvis, -11, -5), ...at(pose.pelvis, 11, -5), RAMP.white[2]);
  },
  longcoat(img, { put, line, has }, { at, waist }, pose) {
    triangle(img, has, put, at(pose.chest, -2, 10), at(pose.chest, 8, 10), at(pose.chest, 3, -3), () => RAMP.white[2]);
    for (const [side, color] of [[-4, RAMP.white[2]], [8, RAMP.white[3]]]) {
      line(...at(pose.chest, side, 9), ...at(waist, 3, 4), color);
      line(...at(pose.chest, side + 1, 9), ...at(waist, 4, 4), RAMP.white[1]);
    }
    line(...at(waist, 3, 4), ...at(pose.pelvis, 3, -12), LINE.gi);
    for (const rise of [0, -5]) {
      const button = at(waist, 6, rise + 2);
      put(Math.floor(button[0]), Math.floor(button[1]), RAMP.white[3]);
    }
    line(...at(pose.chest, -8, -3), ...at(waist, -5, 2), RAMP.gi[0]);
  },
  hoodie(img, { line }, { at, waist }, pose) {
    // Kangaroo pocket and drawstrings.
    line(...at(waist, -5, 3), ...at(waist, 8, 3), RAMP.gi[0]);
    line(...at(waist, -5, 3), ...at(waist, -7, -4), RAMP.gi[0]);
    line(...at(waist, 8, 3), ...at(waist, 10, -4), RAMP.gi[0]);
    line(...at(pose.chest, 1, 7), ...at(pose.chest, 2, -3), RAMP.white[2]);
    line(...at(pose.chest, 6, 7), ...at(pose.chest, 7, -2), RAMP.white[2]);
  },
  workcoat(img, { put, line, has }, { at, waist }, pose) {
    for (const [rise, color] of [[0, RAMP.white[3]], [-1, RAMP.white[2]], [-2, RAMP.white[2]], [-3, RAMP.white[1]]]) {
      line(...at(pose.chest, -11, rise - 1), ...at(pose.chest, 11, rise - 1), color);
    }
    line(...at(pose.chest, 3, 10), ...at(waist, 3, -5), LINE.gi);
    triangle(img, has, put, at(waist, -7, 4), at(waist, -1, 4), at(waist, -4, -2), () => RAMP.gi[0]);
    line(...at(waist, -7, 4), ...at(waist, -1, 4), RAMP.white[1]);
  },
  tunic(img, { line }, { at, waist }, pose) {
    // Coral edge running from the shoulder to the hip.
    for (const [shift, color] of [[0, RAMP.white[2]], [1, RAMP.white[3]], [-1, RAMP.white[1]]]) {
      line(...at(pose.chest, -5 + shift, 9), ...at(waist, 8 + shift, 1), color);
    }
    line(...at(pose.chest, 8, 8), ...at(pose.chest, 4, 3), RAMP.white[2]);
    line(...at(pose.pelvis, 0, -2), ...at(pose.pelvis, 1, -11), LINE.gi);
  },
  waistcoat(img, { put, line, has }, { at, waist }, pose) {
    triangle(img, has, put, at(pose.chest, -5, 10), at(pose.chest, 10, 10), at(waist, 3, 1), () => RAMP.white[2]);
    line(...at(pose.chest, -5, 10), ...at(waist, 3, 1), RAMP.gi[3]);
    line(...at(pose.chest, 10, 9), ...at(waist, 3, 1), RAMP.gi[3]);
    // Tie.
    line(...at(pose.chest, 3, 8), ...at(waist, 3, 4), LINE.gi);
    line(...at(pose.chest, 4, 8), ...at(waist, 4, 4), RAMP.gi[1]);
    for (const rise of [-1, -4]) {
      const button = at(waist, 3, rise);
      put(Math.floor(button[0]), Math.floor(button[1]), RAMP.white[3]);
    }
  },
};

/**
 * Coat or tunic skirt. A short one is a flap along each thigh, so it swings with
 * the legs. A long coat hangs from the hips instead: flaps that followed bent
 * thighs looked like an extra pair of legs.
 */
function skirtOf(pose) {
  const { at } = torsoFrame(pose);
  const legs = ['far', 'near'].map(side => solveLeg(pose, side));
  const lying = Math.abs(pose.chest[0] - pose.pelvis[0]) > Math.abs(pose.chest[1] - pose.pelvis[1]);
  if (L.long && !lying) {
    const [px, py] = pose.pelvis;
    const knees = legs.map(leg => leg.knee[0]);
    const bottom = Math.min(py + 19 * L.sy, Math.max(...legs.map(leg => leg.knee[1])) + 4);
    const back = [px + Math.min(-7, (Math.min(...knees) - px) * 0.8), bottom - 1];
    const front = [px + Math.max(7, (Math.max(...knees) - px) * 0.6), bottom];
    const caps = [back, lerp(back, front, 0.5), front]
      .map((end, i) => cap(at(pose.pelvis, (i - 1) * 5, 2), end, thick(7), thick(5)));
    // One edge, just inside the rounded bottom.
    return { caps, edges: [[add(back, 0, 2), add(front, 0, 2)]] };
  }
  const length = lying ? Math.min(L.skirt, 0.55) : L.skirt;
  const ends = legs.map(({ hip, knee }, i) => add(lerp(hip, knee, length), i ? -1 : 1, 0));
  const edges = ends.map(end => {
    const [ux, uy] = unit(pose.pelvis, end), wide = thick(6.5);
    const x = end[0] + ux * thick(2.2), y = end[1] + uy * thick(2.2);
    return [[x - uy * wide, y + ux * wide], [x + uy * wide, y - ux * wide]];
  });
  return { caps: ends.map((end, i) => cap(at(pose.pelvis, i ? -4 : 4, 2), end, thick(6.5), thick(5.4))), edges };
}

/** Edge along the bottom, so the garment ends visibly. */
function hem(line, { edges }) {
  const color = L.hem ? RAMP.white[2] : LINE.gi;
  for (const [a, b] of edges) for (const drop of [0, 1]) line(a[0], a[1] + drop, b[0], b[1] + drop, color);
}

function drawTorso(img, pose) {
  const frame = torsoFrame(pose);
  const { at, waist } = frame;
  const caps = [
    cap(at(pose.chest, -7, 3), at(pose.chest, 7, 3), thick(8.2)),
    cap(pose.chest, waist, thick(10.6), thick(8.2)),
    cap(waist, pose.pelvis, thick(8.2), thick(9)),
    cap(at(pose.pelvis, -4, 1), at(pose.pelvis, -7, -6), thick(5.5), thick(4.4)),
    cap(at(pose.pelvis, 4, 1), at(pose.pelvis, 7, -6), thick(5.5), thick(4.4)),
  ];
  const skirt = L.skirt ? skirtOf(pose) : undefined;
  if (skirt) caps.push(...skirt.caps);
  part(img, 'gi', caps, {
    details: tools => {
      TORSO[L.torso](img, tools, frame, pose);
      if (skirt) hem(tools.line, skirt);
    },
  });
}

function drawBelt(img, pose) {
  if (L.belt === 'none') return;
  const { at, waist } = torsoFrame(pose);
  const material = L.belt === 'sash' ? 'white' : 'belt';
  const a = at(waist, -8.5, 0), b = at(waist, 9, 0);
  part(img, material, [cap(a, b, L.belt === 'sash' ? 3 : 2.7)]);
  const knot = at(waist, 4, -0.5);
  const sway = pose.beltSway ?? 0;
  if (L.belt === 'buckle') {
    img.rect(Math.round(knot[0]) - 2, Math.round(knot[1]) - 1, 5, 3, RAMP.white[2]);
    img.put(Math.round(knot[0]), Math.round(knot[1]), LINE.belt);
    return;
  }
  part(img, material, [cap(knot, add(knot, -2 + sway, 12), 1.8, 1.5)]);
  part(img, material, [cap(knot, add(knot, 4 + sway, 10), 1.8, 1.5)]);
  part(img, material, [cap(add(knot, -1, 0), add(knot, 1, 0), 3)]);
  if (L.belt !== 'knot') return;
  img.put(Math.round(knot[0] + 4 + sway), Math.round(knot[1] + 9), '#e8b64a');
  img.put(Math.round(knot[0] - 2 + sway), Math.round(knot[1] + 11), '#e8b64a');
}

function headOrigin(pose) {
  const neck = pose.neck;
  return [Math.round(neck[0] - 11), Math.round(neck[1] - 19)];
}

/** Headband ribbons, a long scarf or a ponytail: whatever trails behind the look. */
const TRAILS = {
  headband: { material: 'white', from: (lying, hx, hy) => [hx + 3, hy + 9], strands: [[0, 7, 0.9, 1.6, 1.1], [1.4, 6, 3.6, 1.6, 1.1]] },
  scarf: { material: 'white', from: (lying, hx, hy) => [hx + 7, hy + 21], strands: [[0, 7, 1.4, 3, 2.1], [1.8, 5, 4.2, 2.6, 1.8]] },
  ponytail: { material: 'hair', from: (lying, hx, hy) => [hx + 5, hy + 4], strands: [[0.6, 6, 3.4, 3.4, 1.2]] },
};

function drawTails(img, pose) {
  const trail = TRAILS[L.tails];
  if (!trail) return;
  const lying = pose.headTurn === 1;
  const [hx, hy] = headOrigin(pose);
  const knot = lying ? [pose.neck[0] - 10, pose.neck[1] + 4] : trail.from(lying, hx, hy);
  const tail = pose.tail ?? { phase: 0, lift: 0 };
  trail.strands.forEach(([offset, length, drop, width, tip], strand) => {
    let from = knot;
    const ribbon = [];
    for (let k = 1; k <= length; k++) {
      const to = lying
        ? [knot[0] - k * 3, Math.min(105, knot[1] + k * 1.2 + offset)]
        : [knot[0] - k * 3.2, knot[1] + k * (drop - tail.lift * 0.8) + Math.sin(tail.phase + offset + k * 0.95) * 1.3];
      // The ponytail swells and tapers; ribbons stay even.
      const radius = L.tails === 'ponytail' ? Math.max(tip, width - Math.abs(k - 2) * 0.55) : k < length ? width : tip;
      ribbon.push(cap(from, to, radius));
      from = to;
    }
    // One part per ribbon, so no rim splits it into beads.
    part(img, trail.material, ribbon, { dim: strand ? 1 : 0 });
  });
}

function drawHead(img, pose) {
  const face = HEAD_FACE[pose.face ?? 'normal'];
  const rows = [...(L.headTop ?? HEAD_TOP), ...(L.face ? L.face(face) : face)].map(row => row.padEnd(22, '.'));
  if (pose.headTurn === 1) {
    // Lying on the back: crown to the left, face to the sky.
    stamp(img, rows, Math.round(pose.neck[0] - 19), Math.round(pose.neck[1] - 13), { turn: 1 });
    return;
  }
  const [x, y] = headOrigin(pose);
  stamp(img, rows, x, y);
}

function outline(img) {
  const rim = [];
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
    if (img.alpha(x, y)) continue;
    if (img.alpha(x + 1, y) || img.alpha(x - 1, y) || img.alpha(x, y + 1) || img.alpha(x, y - 1)) rim.push([x, y]);
  }
  for (const [x, y] of rim) img.put(x, y, INK);
}

/** Stretches a pose around the feet to the look's height and width. */
function sized(pose) {
  if (L.sx === 1 && L.sy === 1) return pose;
  const at = p => [PIVOT.x + (p[0] - PIVOT.x) * L.sx, PIVOT.y + (p[1] - PIVOT.y) * L.sy];
  const arm = a => ({ ...a, shoulder: at(a.shoulder), hand: at(a.hand) });
  const leg = l => ({ ...l, ankle: at(l.ankle) });
  return {
    ...pose, pelvis: at(pose.pelvis), chest: at(pose.chest), neck: at(pose.neck),
    near: arm(pose.near), far: arm(pose.far), nearLeg: leg(pose.nearLeg), farLeg: leg(pose.farLeg),
  };
}

export function renderPose(spec, look = LOOKS.P1) {
  wear(look);
  const pose = sized(spec);
  const img = new Img(CELL.w, CELL.h);
  drawArm(img, pose, 'far');
  drawLeg(img, pose, 'far');
  drawTails(img, pose);
  if (!pose.kickFront) drawLeg(img, pose, 'near');
  drawTorso(img, pose);
  drawBelt(img, pose);
  if (pose.kickFront) drawLeg(img, pose, 'near');
  part(img, 'skin', [cap(lerp(pose.chest, pose.neck, 0.55), pose.neck, thick(5), thick(4.4))], { dim: 1 });
  if (L.tails === 'scarf') part(img, 'white', [cap(add(pose.neck, -5, 1), add(pose.neck, 5, 2), 3.2)]);
  drawHead(img, pose);
  drawArm(img, pose, 'near');
  outline(img);
  return img;
}
// ---------------------------------------------------------------- poses
/**
 * Builds one pose. `p` = pelvis, `c` = chest; hands and ankles are absolute
 * cell coordinates, so a frame reads like a storyboard. "near" is the rear,
 * viewer-side arm and leg; "far" is the lead side.
 */
function pose({ p, c, neck, nh, fh, na, fa, ns, fs, nb = 1, fb = 1, nk = -1, fk = -1, nf, ff, nfist, ffist, ...rest }) {
  const up = unit(p, c);
  const n = neck ?? [c[0] + up[0] * 11.5 + 1.5, c[1] + up[1] * 11.5];
  return {
    pelvis: p, chest: c, neck: n,
    near: { shoulder: ns ?? add(c, -8, -5), hand: nh, bend: nb, fist: nfist },
    far: { shoulder: fs ?? add(c, 8, -5), hand: fh, bend: fb, fist: ffist },
    nearLeg: { ankle: na, bend: nk, foot: nf },
    farLeg: { ankle: fa, bend: fk, foot: ff },
    ...rest,
  };
}

function idle(f) {
  const breathe = [0, 0, 1, 2, 2, 1][f];
  const hands = [0, 0, 0, 1, 1, 1][f];
  return pose({
    p: [78, 67 + (breathe > 1 ? 1 : 0)], c: [81, 49 + breathe * 0.7],
    nh: [89, 53 + hands], fh: [109, 45 + hands],
    na: [60, 104], fa: [97, 104], nf: [1, 0], ff: [1, 0],
    tail: { phase: f / 6 * Math.PI * 2, lift: 0.1 }, beltSway: [0, 0, 1, 1, 1, 0][f],
  });
}

function walk(f) {
  const phase = f / 8 * Math.PI * 2;
  const foot = (offset, centre) => {
    const a = (phase + offset) % (Math.PI * 2);
    const swinging = a > Math.PI;
    return {
      at: [centre + 15 * Math.cos(a), 104 - (swinging ? -Math.sin(a) * 9 : 0)],
      angle: swinging ? [1, 0.45 * Math.sin(a * 1)] : [1, 0],
    };
  };
  const near = foot(Math.PI, 74), far = foot(0, 83);
  const bob = Math.round(Math.cos(phase * 2) * 1.4);
  const swing = Math.sin(phase) * 2.5;
  return pose({
    p: [79, 66 + bob], c: [83, 49 + bob],
    nh: [89 + swing, 54 + bob], fh: [108 - swing, 46 + bob],
    na: near.at, fa: far.at, nf: near.angle, ff: far.angle,
    tail: { phase: phase * 2, lift: 0.6 }, beltSway: -1,
  });
}

const jump = [
  pose({ p: [79, 63], c: [82, 45], nh: [86, 40], fh: [104, 34], na: [66, 98], fa: [93, 90], nf: [0.7, 0.7], ff: [1, 0.4], tail: { phase: 0, lift: -0.5 }, beltSway: 1 }),
  pose({ p: [80, 62], c: [83, 45], nh: [91, 44], fh: [108, 40], na: [68, 86], fa: [94, 84], nf: [0.8, 0.6], ff: [1, 0.3], tail: { phase: 1.6, lift: 0.9 }, beltSway: -2 }),
  pose({ p: [79, 64], c: [82, 46], nh: [80, 36], fh: [108, 38], na: [66, 96], fa: [96, 97], nf: [0.8, 0.5], ff: [1, 0.2], face: 'normal', tail: { phase: 3.1, lift: 2.4 }, beltSway: -1 }),
];

const punch = [
  // wind-up: rear fist at the hip, lead hand measuring the distance
  pose({ p: [76, 69], c: [76, 51], ns: [66, 46], fs: [85, 44], nh: [70, 57], nb: 1, fh: [110, 46], ffist: 'open', na: [58, 104], fa: [95, 104], tail: { phase: 0, lift: 0.2 } }),
  // full extension
  pose({ p: [85, 70], c: [92, 53], ns: [98, 47], fs: [84, 46], nh: [128, 45], nfist: 'punch', fh: [96, 56], na: [59, 104], fa: [106, 104], nk: -1, face: 'shout', tail: { phase: 1.2, lift: 1.7 }, beltSway: -3 }),
  pose({ p: [83, 69], c: [89, 52], ns: [89, 47], fs: [90, 45], nh: [114, 47], nfist: 'punch', fh: [101, 49], na: [59, 104], fa: [103, 104], face: 'shout', tail: { phase: 2.2, lift: 1.1 }, beltSway: -1 }),
  pose({ p: [79, 68], c: [83, 50], nh: [92, 53], fh: [108, 45], na: [60, 104], fa: [98, 104], tail: { phase: 3.3, lift: 0.4 } }),
];

const kick = [
  // chamber
  pose({ p: [79, 66], c: [77, 48], nh: [87, 46], fh: [101, 43], na: [85, 83], fa: [83, 104], nf: [0.8, 0.7], ff: [0.6, 0], fk: -1, kickFront: true, tail: { phase: 0, lift: 0.2 } }),
  // drive
  pose({ p: [79, 66], c: [70, 50], nh: [78, 45], fh: [92, 39], na: [108, 70], fa: [79, 104], nf: [0.6, -0.8], ff: [-0.5, 0], kickFront: true, face: 'shout', tail: { phase: 1, lift: 0 }, beltSway: 2 }),
  // full side kick
  pose({ p: [80, 66], c: [64, 55], neck: [57, 46], nh: [66, 51], fh: [82, 39], ffist: 'guard', fs: [70, 48], ns: [58, 52], na: [123, 56], fa: [78, 104], nf: [0.45, -0.9], ff: [-1, 0], kickFront: true, face: 'shout', tail: { phase: 2, lift: 0.4 }, beltSway: 4 }),
  // retract
  pose({ p: [79, 66], c: [72, 51], nh: [80, 46], fh: [95, 41], na: [96, 80], fa: [81, 104], nf: [0.8, 0.2], ff: [-0.4, 0], kickFront: true, tail: { phase: 3, lift: 0.5 }, beltSway: 1 }),
  // set down
  pose({ p: [79, 67], c: [80, 49], nh: [89, 53], fh: [108, 45], na: [66, 101], fa: [91, 104], nf: [1, 0.2], tail: { phase: 4, lift: 0.3 } }),
];

const jumpkick = [
  pose({ p: [78, 61], c: [76, 43], nh: [84, 38], fh: [102, 34], na: [88, 80], fa: [68, 82], nf: [0.9, 0.4], ff: [0.5, 0.8], kickFront: true, tail: { phase: 0, lift: 1 } }),
  pose({ p: [79, 61], c: [66, 48], neck: [60, 39], nh: [50, 56], nb: -1, fh: [86, 34], fs: [72, 42], ns: [60, 46], na: [120, 80], fa: [68, 80], nf: [0.9, -0.4], ff: [0.3, 0.9], fk: -1, kickFront: true, face: 'shout', tail: { phase: 1.3, lift: 2.6 }, beltSway: -4 }),
  pose({ p: [79, 61], c: [67, 47], neck: [61, 38], nh: [49, 52], nb: -1, fh: [87, 34], fs: [73, 41], ns: [61, 45], na: [119, 79], fa: [69, 82], nf: [0.9, -0.4], ff: [0.3, 0.9], kickFront: true, face: 'shout', tail: { phase: 2.6, lift: 2.6 }, beltSway: -3 }),
  pose({ p: [79, 62], c: [76, 44], nh: [84, 40], fh: [102, 37], na: [94, 86], fa: [68, 90], nf: [0.9, 0.3], ff: [0.6, 0.6], kickFront: true, tail: { phase: 3.9, lift: 1.2 } }),
];

const hit = [
  pose({ p: [75, 68], c: [68, 51], neck: [63, 41], nh: [50, 66], nfist: 'open', fh: [96, 38], ffist: 'open', nb: 1, na: [58, 104], fa: [94, 101], ff: [1, -0.25], face: 'hurt', tail: { phase: 0, lift: 2 }, beltSway: 4 }),
  pose({ p: [73, 69], c: [65, 53], neck: [58, 44], nh: [44, 68], nfist: 'open', fh: [92, 47], ffist: 'open', na: [55, 104], fa: [92, 104], face: 'hurt', tail: { phase: 1.5, lift: 1.3 }, beltSway: 3 }),
  pose({ p: [76, 69], c: [74, 52], nh: [80, 52], fh: [99, 49], na: [58, 104], fa: [95, 104], face: 'hurt', tail: { phase: 3, lift: 0.5 }, beltSway: 1 }),
];

const ko = [
  pose({ p: [76, 72], c: [62, 60], neck: [54, 51], nh: [38, 48], nfist: 'open', fh: [80, 38], ffist: 'open', na: [96, 99], fa: [108, 84], nf: [0.8, -0.5], ff: [0.7, -0.7], face: 'hurt', tail: { phase: 0, lift: 2.4 }, beltSway: 5 }),
  pose({ p: [76, 89], c: [59, 82], neck: [49, 76], nh: [34, 79], nfist: 'open', fh: [72, 60], ffist: 'open', nb: -1, na: [112, 101], fa: [114, 86], nf: [0.6, -0.8], ff: [0.6, -0.8], face: 'hurt', tail: { phase: 2, lift: 2.8 }, beltSway: 4 }),
  pose({ p: [80, 95], c: [63, 94], neck: [52, 95], ns: [62, 97], fs: [64, 90], nh: [80, 101], nb: -1, nfist: 'open', fh: [44, 81], ffist: 'open', fb: -1, na: [119, 101], fa: [106, 90], nk: -1, nf: [0.3, -1], ff: [0.8, -0.5], face: 'out', headTurn: 1, beltSway: 0 }),
  pose({ p: [80, 97], c: [63, 96], neck: [52, 96], ns: [62, 97], fs: [64, 92], nh: [84, 101], nb: -1, nfist: 'open', fh: [86, 92], ffist: 'open', na: [121, 101], fa: [112, 98], nf: [0.25, -1], ff: [0.4, -0.9], face: 'out', headTurn: 1, beltSway: 0 }),
];

// ---------------------------------------------------------------- item poses
// Items are not part of these frames: the game places them on the `hand` anchor.
const pickup = [
  pose({ p: [80, 76], c: [89, 63], nh: [108, 90], fh: [103, 68], na: [60, 104], fa: [99, 104], tail: { phase: 0, lift: 0.6 }, beltSway: 2 }),
  // hand on the floor, where the object was
  pose({ p: [79, 82], c: [93, 73], nh: [108, 100], nfist: 'open', fh: [98, 86], na: [58, 104], fa: [99, 104], tail: { phase: 1, lift: -0.4 }, beltSway: 3 }),
  pose({ p: [79, 73], c: [85, 56], nh: [103, 72], fh: [106, 54], na: [60, 104], fa: [98, 104], tail: { phase: 2, lift: 1.4 }, beltSway: 1 }),
];

// The object has already left the hand when this starts, so it opens on the
// release: a low underarm toss, because the rules throw from just above the
// knee (z = 12) and the drawing must not suggest anything else.
const toss = [
  pose({ p: [83, 77], c: [94, 65], ns: [94, 61], fs: [87, 58], nh: [113, 82], nfist: 'open', fh: [72, 68], na: [59, 104], fa: [106, 104], face: 'shout', tail: { phase: 1, lift: 2 }, beltSway: -3 }),
  pose({ p: [83, 72], c: [91, 57], ns: [90, 52], fs: [84, 51], nh: [116, 62], nfist: 'open', fh: [70, 64], na: [59, 104], fa: [106, 104], face: 'shout', tail: { phase: 2, lift: 1.4 }, beltSway: -2 }),
  pose({ p: [80, 69], c: [85, 51], nh: [100, 56], fh: [105, 47], na: [60, 104], fa: [99, 104], tail: { phase: 3, lift: 0.5 } }),
];

// Overhand strike with a held object. Drawn only: no rule uses it yet.
const swing = [
  pose({ p: [76, 68], c: [74, 50], ns: [68, 45], nh: [56, 32], nb: -1, fh: [106, 46], ffist: 'open', na: [58, 104], fa: [96, 104], tail: { phase: 0, lift: 0.4 }, beltSway: 2 }),
  pose({ p: [83, 69], c: [87, 51], ns: [86, 45], nh: [108, 28], fh: [98, 56], na: [59, 104], fa: [103, 104], face: 'shout', tail: { phase: 1, lift: 1.6 }, beltSway: -2 }),
  pose({ p: [85, 71], c: [94, 56], ns: [95, 50], fs: [86, 49], nh: [122, 60], fh: [82, 60], na: [59, 104], fa: [106, 104], face: 'shout', tail: { phase: 2, lift: 1.8 }, beltSway: -3 }),
  pose({ p: [81, 69], c: [87, 53], nh: [106, 68], fh: [104, 50], na: [60, 104], fa: [100, 104], tail: { phase: 3, lift: 0.8 } }),
];

// ---------------------------------------------------------------- fighter throws and guard
// Approved design, no rules yet: these are drawn only. The other fighter is not
// part of the thrower's frames; `carry` says where to put them.
const knockdown = [
  pose({ p: [74, 70], c: [64, 55], neck: [57, 46], nh: [50, 68], nfist: 'open', fh: [90, 34], ffist: 'open', na: [88, 101], fa: [104, 92], nf: [0.8, -0.3], ff: [0.7, -0.6], face: 'hurt', tail: { phase: 0, lift: 2.2 }, beltSway: 4 }),
  pose({ p: [77, 73], c: [62, 61], neck: [54, 53], nh: [42, 76], nfist: 'open', fh: [86, 36], ffist: 'open', na: [99, 97], fa: [110, 82], nf: [0.7, -0.6], ff: [0.7, -0.7], face: 'hurt', tail: { phase: 0.8, lift: 2.6 }, beltSway: 5 }),
  pose({ p: [80, 78], c: [62, 70], neck: [52, 64], ns: [63, 70], nh: [46, 90], nfist: 'open', fh: [76, 46], ffist: 'open', nb: -1, na: [110, 86], fa: [112, 70], nf: [0.6, -0.8], ff: [0.6, -0.8], face: 'hurt', tail: { phase: 1.6, lift: 2.8 }, beltSway: 5 }),
  // impact
  pose({ p: [80, 96], c: [63, 93], neck: [52, 92], ns: [62, 95], fs: [64, 89], nh: [40, 101], nb: -1, nfist: 'open', fh: [80, 76], ffist: 'open', na: [120, 94], fa: [110, 80], nf: [0.3, -1], ff: [0.6, -0.8], face: 'hurt', headTurn: 1, beltSway: 2 }),
];

// Down but not out: propped on an elbow with the head up and a knee raised, so
// the silhouette differs from the flat knockout even before the stars.
const down = [0, 1].map(f => pose({
  p: [85, 97], c: [68, 86 - f], neck: [63, 76 - f], ns: [62, 84 - f], fs: [73, 82 - f], nh: [44, 101], nfist: 'open',
  fh: [93, 88 - f], na: [121, 101], fa: [103, 101], nf: [0.3, -1], ff: [1, 0], face: 'hurt', tail: { phase: f * 1.5, lift: -0.4 }, beltSway: 2,
}));
const getup = [
  pose({ p: [83, 93], c: [75, 75], neck: [73, 63], nh: [57, 100], nfist: 'open', fh: [92, 82], na: [117, 101], fa: [105, 96], nf: [0.4, -1], ff: [1, 0], face: 'hurt', tail: { phase: 0, lift: -0.3 }, beltSway: 2 }),
  pose({ p: [80, 83], c: [87, 67], nh: [99, 99], nfist: 'open', fh: [106, 72], na: [58, 104], fa: [98, 104], tail: { phase: 1.5, lift: 0.2 }, beltSway: 3 }),
  pose({ p: [79, 72], c: [83, 54], nh: [92, 58], fh: [108, 50], na: [60, 104], fa: [97, 104], tail: { phase: 3, lift: 1 }, beltSway: 1 }),
];

const grab = [
  pose({ p: [80, 69], c: [84, 51], nh: [106, 58], nfist: 'open', fh: [111, 46], ffist: 'open', na: [59, 104], fa: [101, 104], tail: { phase: 0, lift: 0.5 } }),
  pose({ p: [85, 71], c: [93, 55], ns: [90, 50], fs: [99, 49], nh: [118, 57], nfist: 'open', fh: [123, 46], ffist: 'open', na: [59, 104], fa: [106, 104], face: 'shout', tail: { phase: 1.3, lift: 1.6 }, beltSway: -2 }),
  // hold on
  pose({ p: [82, 70], c: [87, 52], nh: [108, 56], fh: [114, 47], na: [59, 104], fa: [103, 104], face: 'shout', tail: { phase: 2.6, lift: 0.9 }, beltSway: -1 }),
];

const lift = [
  pose({ p: [78, 83], c: [89, 70], nh: [108, 90], nfist: 'open', fh: [117, 86], ffist: 'open', na: [58, 104], fa: [100, 104], tail: { phase: 0, lift: 0.4 }, beltSway: 2 }),
  pose({ p: [79, 74], c: [81, 56], nh: [101, 54], fh: [108, 49], na: [59, 104], fa: [100, 104], face: 'shout', tail: { phase: 1.4, lift: 1.2 } }),
  // overhead
  pose({ p: [80, 69], c: [82, 52], ns: [73, 47], fs: [91, 47], nh: [68, 22], nb: -1, nfist: 'open', fh: [101, 20], ffist: 'open', na: [60, 104], fa: [100, 104], face: 'shout', tail: { phase: 2.8, lift: 0.3 }, beltSway: 1 }),
];

const throwBody = [
  pose({ p: [76, 70], c: [72, 53], ns: [64, 49], fs: [81, 47], nh: [52, 28], nb: -1, nfist: 'open', fh: [83, 20], ffist: 'open', na: [58, 104], fa: [98, 104], face: 'shout', tail: { phase: 0, lift: 0.3 }, beltSway: 2 }),
  pose({ p: [83, 70], c: [89, 54], ns: [83, 48], fs: [97, 48], nh: [98, 23], nb: -1, nfist: 'open', fh: [121, 32], ffist: 'open', na: [59, 104], fa: [104, 104], face: 'shout', tail: { phase: 1.3, lift: 1.5 }, beltSway: -2 }),
  // released
  pose({ p: [86, 72], c: [98, 60], ns: [97, 54], fs: [98, 52], nh: [123, 65], nfist: 'open', fh: [125, 52], ffist: 'open', na: [59, 104], fa: [108, 104], face: 'shout', tail: { phase: 2.6, lift: 2.4 }, beltSway: -4 }),
  pose({ p: [81, 69], c: [87, 53], nh: [104, 72], fh: [106, 52], na: [60, 104], fa: [100, 104], tail: { phase: 3.9, lift: 1 }, beltSway: -1 }),
];

// The same fighter as the body being carried overhead: on their back, limbs hanging.
const carried = [0, 1].map(f => pose({
  p: [80, 78], c: [63, 76 + f], neck: [52, 77 + f], ns: [62, 78], fs: [64, 74 + f], nh: [42 + f, 99], nb: -1, nfist: 'open',
  fh: [76 - f, 98], ffist: 'open', na: [115 - f, 98], fa: [113, 93 + f * 2], nf: [0.6, 0.8], ff: [0.8, 0.6], face: 'hurt', headTurn: 1, beltSway: f,
}));

const thrown = [
  pose({ p: [80, 72], c: [64, 66], neck: [54, 63], nh: [40, 48], nfist: 'open', fh: [70, 40], ffist: 'open', na: [112, 62], fa: [104, 86], nf: [0.5, -0.9], ff: [0.8, 0.5], face: 'hurt', headTurn: 1, beltSway: 4 }),
  pose({ p: [80, 72], c: [64, 72], neck: [53, 72], nh: [40, 88], nfist: 'open', fh: [78, 48], ffist: 'open', na: [115, 84], fa: [106, 58], nf: [0.8, 0.4], ff: [0.4, -0.9], face: 'hurt', headTurn: 1, beltSway: -4 }),
];

// Forearms up in front of the face, weight back.
const guard = [
  pose({ p: [76, 71], c: [76, 54], ns: [69, 49], fs: [84, 49], nh: [99, 52], fh: [103, 37], na: [57, 104], fa: [97, 104], tail: { phase: 0, lift: 0.2 }, beltSway: 1 }),
  pose({ p: [75, 72], c: [74, 55], ns: [67, 50], fs: [82, 50], nh: [97, 54], fh: [101, 39], na: [57, 104], fa: [97, 104], tail: { phase: 1.6, lift: 0.1 }, beltSway: 1 }),
];

/**
 * Where a held object sits, per frame: which arm, its direction in degrees
 * (0 = up, clockwise, facing right) and whether it is in front of the fighter.
 * The lead hand carries while standing and moving, so the face stays clear; the
 * rear hand picks up, throws and swings.
 */
const HOLD = {
  idle: ['far', 45], walk: ['far', 45], jump: ['far', 0], punch: ['far', [0, 45, 45, 45]],
  kick: ['far', [45, 0, 0, 45, 45]], jumpkick: ['far', 45], hit: ['far', 0], ko: ['far', 90],
  pickup: ['near', [90, 90, 45]], throw: ['near', [90, 135, 45]], swing: ['near', [315, 0, 90, 135], [false, true, true, true]],
};

export function handAnchor(spec, tag, frame, look = LOOKS.P1) {
  wear(look);
  const [side, angle, front = true] = HOLD[tag] ?? ['far', 45];
  const { fist } = solveArm(sized(spec)[side]);
  const pick = value => (Array.isArray(value) ? value[frame] : value);
  return { x: Math.round(fist[0]), y: Math.round(fist[1]), angle: pick(angle), front: pick(front) };
}
/**
 * Where the other fighter goes, between both fists. `angle` turns their frame
 * clockwise; they are drawn behind the thrower's hands. A null angle means the
 * hands are empty on that frame.
 */
const CARRY = { grab: [null, null, 0], lift: [0, 0, 0], 'throw-body': [350, 20, null, null] };
export function carryAnchor(spec, tag, frame, look = LOOKS.P1) {
  const angle = CARRY[tag]?.[frame];
  if (angle === null || angle === undefined) return undefined;
  wear(look);
  const pose = sized(spec);
  const [x, y] = lerp(solveArm(pose.near).fist, solveArm(pose.far).fist, 0.5);
  return { x: Math.round(x), y: Math.round(y), angle, front: false };
}

/** The body point that goes on a `carry` anchor: the back when carried, the middle when flying. */
const GRIP = { carried: 9, thrown: 0 };
export function bodyGrip(spec, tag, look = LOOKS.P1) {
  if (!(tag in GRIP)) return undefined;
  wear(look);
  const pose = sized(spec);
  const [x, y] = lerp(pose.pelvis, pose.chest, 0.5);
  return { x: Math.round(x), y: Math.round(y + thick(GRIP[tag])) };
}

/** Durations in ms. Attack tags add up to the simulation's startup, active and recovery ticks. */
export const TAGS = [
  { name: 'idle', frames: [0, 1, 2, 3, 4, 5].map(idle), ms: [150, 150, 150, 150, 150, 150] },
  { name: 'walk', frames: [0, 1, 2, 3, 4, 5, 6, 7].map(walk), ms: [67, 67, 67, 67, 67, 67, 67, 67] },
  { name: 'jump', frames: jump, ms: [100, 100, 100] },
  { name: 'punch', frames: punch, ms: [67, 83, 100, 100] },
  { name: 'kick', frames: kick, ms: [67, 50, 100, 133, 133] },
  { name: 'jumpkick', frames: jumpkick, ms: [100, 117, 150, 150] },
  { name: 'hit', frames: hit, ms: [67, 67, 66] },
  { name: 'ko', frames: ko, ms: [100, 100, 133, 500] },
  { name: 'pickup', frames: pickup, ms: [60, 80, 60] },
  { name: 'throw', frames: toss, ms: [80, 100, 70] },
  { name: 'swing', frames: swing, ms: [120, 70, 90, 120] },
  { name: 'knockdown', frames: knockdown, ms: [60, 70, 90, 130] },
  { name: 'down', frames: down, ms: [400, 400] },
  { name: 'getup', frames: getup, ms: [150, 120, 100] },
  { name: 'grab', frames: grab, ms: [70, 80, 100] },
  { name: 'lift', frames: lift, ms: [100, 100, 150] },
  { name: 'throw-body', frames: throwBody, ms: [90, 80, 100, 130] },
  { name: 'carried', frames: carried, ms: [200, 200] },
  { name: 'thrown', frames: thrown, ms: [80, 80] },
  { name: 'guard', frames: guard, ms: [200, 200] },
];

/** Opaque bounds of a cell image. */
function bounds(img) {
  let left = img.width, top = img.height, right = 0, bottom = 0;
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
    if (!img.alpha(x, y)) continue;
    left = Math.min(left, x); right = Math.max(right, x);
    top = Math.min(top, y); bottom = Math.max(bottom, y);
  }
  return { left, top, right, bottom };
}

export function buildSheet(look = LOOKS.P1) {
  const total = TAGS.reduce((sum, tag) => sum + tag.frames.length, 0);
  const sheet = new Img(COLUMNS * CELL.w, Math.ceil(total / COLUMNS) * CELL.h);
  const frames = [], frameTags = [], images = new Map();
  for (const tag of TAGS) {
    frameTags.push({ name: tag.name, from: frames.length, to: frames.length + tag.frames.length - 1, direction: 'forward' });
    tag.frames.forEach((spec, column) => {
      const x = frames.length % COLUMNS * CELL.w, y = Math.floor(frames.length / COLUMNS) * CELL.h;
      const image = renderPose(spec, look);
      images.set(`${tag.name}-${column}`, image);
      sheet.blit(image, x, y);
      frames.push({
        filename: `${look.id.toLowerCase()} (${tag.name}) ${column}`,
        frame: { x, y, w: CELL.w, h: CELL.h },
        rotated: false, trimmed: false,
        spriteSourceSize: { x: 0, y: 0, w: CELL.w, h: CELL.h },
        sourceSize: { w: CELL.w, h: CELL.h },
        duration: tag.ms[column],
        hand: handAnchor(spec, tag.name, column, look),
        // JSON drops these when the frame has none.
        carry: carryAnchor(spec, tag.name, column, look),
        grip: bodyGrip(spec, tag.name, look),
      });
    });
  }
  const slice = (name, box) => ({ name, color: '#0000ffff', keys: [{ frame: 0, bounds: box }] });
  // The numberplate of a knocked out fighter sits clear above the lying body.
  const lying = bounds(images.get('ko-3'));
  wear(look);
  const head = sized(down[0]).neck;
  const standing = bounds(images.get('idle-0'));
  const portrait = look.id === 'P1' ? { x: 46, y: 14, w: 76, h: 95 }
    : { x: Math.round((standing.left + standing.right) / 2 - 38), y: Math.max(0, standing.top - 3), w: 76, h: 95 };
  const json = {
    frames,
    meta: {
      app: 'TurenkiFight scripts/art/fighters.mjs',
      version: '1.0',
      image: `${look.id.toLowerCase()}.png`,
      format: 'RGBA8888',
      size: { w: sheet.width, h: sheet.height },
      scale: '1',
      frameTags,
      slices: [
        // World anchor between the feet; HUD portrait crop; numberplate spot over a knocked out fighter.
        slice('pivot', { x: PIVOT.x, y: PIVOT.y, w: 1, h: 1 }),
        slice('portrait', portrait),
        slice('ko-marker', { x: 46, y: lying.top - 15, w: 1, h: 1 }),
        // Head of the lying fighter, where the knockdown stars circle.
        slice('down-head', { x: Math.round(head[0]) + 1, y: Math.round(head[1]) - 11, w: 1, h: 1 }),
      ],
    },
  };
  return { sheet, json };
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = new URL('../../public/assets/fighters/', import.meta.url);
  mkdirSync(out, { recursive: true });
  for (const id of process.argv.length > 2 ? process.argv.slice(2) : Object.keys(LOOKS)) {
    const { sheet, json } = buildSheet(LOOKS[id]);
    const name = id.toLowerCase();
    writeFileSync(new URL(`${name}.png`, out), encodePng(sheet));
    writeFileSync(new URL(`${name}.json`, out), JSON.stringify(json, null, 1) + '\n');
    console.log(`${name}.png ${sheet.width}x${sheet.height}, ${json.frames.length} frames`);
  }
}