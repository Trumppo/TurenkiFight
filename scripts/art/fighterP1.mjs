// P1 pilot fighter: red gi and white headband. Original art, CC0 (see LICENSE-ASSETS).
//
// A posed 2D skeleton is shaded like a volume, quantised to a small palette and
// outlined; the head and fists are hand-placed pixel maps.
//
//   node scripts/art/fighterP1.mjs
//
// writes public/assets/fighters/p1.png and p1.json (Aseprite JSON, array form).
// WARNING: this overwrites hand edits made to p1.png.
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Img, encodePng } from './pixelkit.mjs';

export const CELL = { w: 160, h: 112 };
export const PIVOT = { x: 80, y: 108 };
const INK = '#1a1022';

// Four tones per material, darkest first. Shadows lean purple, lights lean warm.
const RAMP = {
  gi: ['#561532', '#8c1f38', '#c9343a', '#f0644a'],
  pants: ['#45122f', '#701a34', '#a22a36', '#cc4640'],
  skin: ['#7c3b45', '#ad5f4e', '#dc956d', '#f8c795'],
  white: ['#6f6488', '#aaa0b6', '#e4dcd2', '#fffaec'],
  belt: ['#0e0b16', '#1d1929', '#322c42', '#4c4560'],
};
const LINE = { gi: '#38091f', pants: '#2e071d', skin: '#54232f', white: '#463d5e', belt: '#08060c' };

// ---------------------------------------------------------------- volumes
const LIGHT = (() => { const v = [0.5, -0.66, 0.56]; const n = Math.hypot(...v); return v.map(c => c / n); })();

const cap = (a, b, ra, rb = ra) => ({ a, b, ra, rb });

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
const HEAD_PALETTE = {
  k: INK, h: '#26131f', H: '#43222a', j: '#6d3a34', J: '#955140',
  s: '#dc956d', S: '#ad5f4e', l: '#f8c795', d: '#7c3b45',
  w: '#e4dcd2', v: '#fffaec', W: '#aaa0b6',
  e: '#fff6e6', p: '#180d1c', m: '#7c2f3c', t: '#fff1dc',
};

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
    let color = HEAD_PALETTE[ch];
    if (dim && ch === 'l') color = HEAD_PALETTE.s;
    else if (dim && ch === 's') color = HEAD_PALETTE.S;
    else if (dim && ch === 'S') color = HEAD_PALETTE.d;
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

function drawArm(img, pose, side) {
  const spec = pose[side], dim = side === 'far' ? 1 : 0;
  const { mid: elbow, end: wrist } = ik(spec.shoulder, spec.hand, 15, 14, spec.bend ?? 1);
  const cuff = lerp(elbow, wrist, 0.28);
  part(img, 'skin', [cap(lerp(elbow, wrist, 0.1), wrist, 4.4, 3.1)], { dim });
  part(img, 'gi', [cap(spec.shoulder, elbow, 6.4, 5.2), cap(elbow, cuff, 5.2, 4.8)], {
    dim,
    details: ({ line }) => {
      const [ux, uy] = unit(elbow, wrist);
      // Cuff trim and the fold inside the elbow.
      line(cuff[0] - uy * 6, cuff[1] + ux * 6, cuff[0] + uy * 6, cuff[1] - ux * 6, RAMP.white[dim ? 1 : 2]);
      line(elbow[0] - 1, elbow[1] - 2, elbow[0] + 2, elbow[1] + 1, LINE.gi);
    },
  });
  const wrap = lerp(elbow, wrist, 0.76);
  part(img, 'white', [cap(wrap, wrist, 3.5, 3.3)], { dim });
  const kind = spec.fist ?? 'guard';
  const [ux, uy] = unit(elbow, wrist);
  const map = FIST[kind];
  stamp(img, map, Math.round(wrist[0] + ux * 3.5 - map[0].length / 2), Math.round(wrist[1] + uy * 3.5 - map.length / 2), { dim: !!dim });
}

function drawLeg(img, pose, side) {
  const spec = pose[side === 'near' ? 'nearLeg' : 'farLeg'], dim = side === 'far' ? 1 : 0;
  const hip = add(pose.pelvis, side === 'near' ? -4 : 4, 1);
  const { mid: knee, end: ankle } = ik(hip, spec.ankle, 22, 21, spec.bend ?? -1);
  const [fx, fy] = spec.foot ?? [1, 0];
  const n = Math.hypot(fx, fy);
  const toe = add(ankle, fx / n * 10, fy / n * 10 + 1.5);
  part(img, 'skin', [cap(add(ankle, 0, 1), add(lerp(ankle, toe, 0.55), 0, 0.5), 4, 3.6), cap(lerp(ankle, toe, 0.55), toe, 3.4, 2.5)], {
    dim,
    details: ({ put }) => { put(toe[0] - 2, toe[1], LINE.skin); },
  });
  const hem = lerp(knee, ankle, 0.82);
  part(img, 'white', [cap(lerp(knee, ankle, 0.76), ankle, 3.5, 3.1)], { dim });
  part(img, 'pants', [cap(hip, knee, 8.2, 6.4), cap(knee, hem, 6.2, 5.6)], {
    dim,
    details: ({ line }) => {
      const [ux, uy] = unit(knee, hem);
      // Creases behind the knee and above the hem sell the loose cloth.
      line(knee[0] - 3, knee[1] - 3, knee[0] + 2, knee[1] + 1, RAMP.pants[0]);
      line(knee[0] + ux * 7 - 3, knee[1] + uy * 7 - 1, knee[0] + ux * 9 + 2, knee[1] + uy * 9, RAMP.pants[0]);
      line(hem[0] - uy * 6 - ux * 2, hem[1] + ux * 6 - uy * 2, hem[0] + uy * 6 - ux * 2, hem[1] - ux * 6 - uy * 2, RAMP.pants[0]);
    },
  });
}

/** Torso frame: `up` runs from the pelvis to the chest, so leaning turns the details too. */
function torsoFrame(pose) {
  const up = unit(pose.pelvis, pose.chest), right = [-up[1], up[0]];
  const waist = lerp(pose.pelvis, pose.chest, 0.3);
  const at = (base, side, rise) => [base[0] + right[0] * side + up[0] * rise, base[1] + right[1] * side + up[1] * rise];
  return { up, right, waist, at };
}

function drawTorso(img, pose) {
  const { at, waist } = torsoFrame(pose);
  const caps = [
    cap(at(pose.chest, -7, 3), at(pose.chest, 7, 3), 8.2),
    cap(pose.chest, waist, 10.6, 8.2),
    cap(waist, pose.pelvis, 8.2, 9),
    cap(at(pose.pelvis, -4, 1), at(pose.pelvis, -7, -6), 5.5, 4.4),
    cap(at(pose.pelvis, 4, 1), at(pose.pelvis, 7, -6), 5.5, 4.4),
  ];
  part(img, 'gi', caps, {
    details: ({ put, line, has }) => {
      const throat = at(pose.chest, 3, 9), point = at(waist, 4, 3);
      const left = at(pose.chest, -3, 9), right = at(pose.chest, 8, 8);
      // Open collar: bare chest, then the two cream lapels of the gi.
      for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
        if (!has(x, y)) continue;
        const inside = (a, b) => (b[0] - a[0]) * (y + 0.5 - a[1]) - (b[1] - a[1]) * (x + 0.5 - a[0]);
        const d1 = inside(left, right), d2 = inside(right, point), d3 = inside(point, left);
        if ((d1 >= 0 && d2 >= 0 && d3 >= 0) || (d1 <= 0 && d2 <= 0 && d3 <= 0)) {
          put(x, y, RAMP.skin[d3 * d3 < 90 ? 1 : 2]);
        }
      }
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
  });
}

function drawBelt(img, pose) {
  const { at, waist } = torsoFrame(pose);
  const a = at(waist, -8.5, 0), b = at(waist, 9, 0);
  part(img, 'belt', [cap(a, b, 2.7)]);
  const knot = at(waist, 4, -0.5);
  const sway = pose.beltSway ?? 0;
  part(img, 'belt', [cap(knot, add(knot, -2 + sway, 12), 1.8, 1.5)]);
  part(img, 'belt', [cap(knot, add(knot, 4 + sway, 10), 1.8, 1.5)]);
  part(img, 'belt', [cap(add(knot, -1, 0), add(knot, 1, 0), 3)]);
  img.put(Math.round(knot[0] + 4 + sway), Math.round(knot[1] + 9), '#e8b64a');
  img.put(Math.round(knot[0] - 2 + sway), Math.round(knot[1] + 11), '#e8b64a');
}

function headOrigin(pose) {
  const neck = pose.neck;
  return [Math.round(neck[0] - 11), Math.round(neck[1] - 19)];
}

function drawHeadbandTails(img, pose) {
  const lying = pose.headTurn === 1;
  const [hx, hy] = headOrigin(pose);
  const knot = lying ? [pose.neck[0] - 10, pose.neck[1] + 4] : [hx + 3, hy + 9];
  const tail = pose.tail ?? { phase: 0, lift: 0 };
  for (const [offset, length, drop] of [[0, 7, 0.9], [1.4, 6, 3.6]]) {
    let from = knot;
    const ribbon = [];
    for (let k = 1; k <= length; k++) {
      const to = lying
        ? [knot[0] - k * 3, Math.min(105, knot[1] + k * 1.2 + offset)]
        : [knot[0] - k * 3.2, knot[1] + k * (drop - tail.lift * 0.8) + Math.sin(tail.phase + offset + k * 0.95) * 1.3];
      ribbon.push(cap(from, to, k < length ? 1.6 : 1.1));
      from = to;
    }
    // One part per ribbon, so no rim splits it into beads.
    part(img, 'white', ribbon, { dim: offset ? 1 : 0 });
  }
}

function drawHead(img, pose) {
  const rows = [...HEAD_TOP, ...HEAD_FACE[pose.face ?? 'normal']];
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

export function renderPose(pose) {
  const img = new Img(CELL.w, CELL.h);
  drawArm(img, pose, 'far');
  drawLeg(img, pose, 'far');
  drawHeadbandTails(img, pose);
  if (!pose.kickFront) drawLeg(img, pose, 'near');
  drawTorso(img, pose);
  drawBelt(img, pose);
  if (pose.kickFront) drawLeg(img, pose, 'near');
  part(img, 'skin', [cap(lerp(pose.chest, pose.neck, 0.55), pose.neck, 5, 4.4)], { dim: 1 });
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
  pose({ p: [80, 78], c: [62, 70], neck: [52, 64], ns: [63, 70], nh: [46, 90], nfist: 'open', fh: [76, 46], ffist: 'open', nb: -1, na: [110, 86], fa: [112, 70], nf: [0.6, -0.8], ff: [0.6, -0.8], face: 'hurt', tail: { phase: 1.6, lift: 2.8 }, beltSway: 5 }),
  // impact
  pose({ p: [80, 96], c: [63, 93], neck: [52, 92], ns: [62, 95], fs: [64, 89], nh: [40, 101], nb: -1, nfist: 'open', fh: [80, 76], ffist: 'open', na: [120, 94], fa: [110, 80], nf: [0.3, -1], ff: [0.6, -0.8], face: 'hurt', headTurn: 1, beltSway: 2 }),
];

// Lying, breathing, eyes open: the game adds circling stars to tell it from a knockout.
const down = [0, 1].map(f => pose({
  p: [80, 97], c: [63, 96 - f], neck: [52, 96 - f], ns: [62, 97], fs: [64, 92 - f], nh: [84, 101], nb: -1, nfist: 'open',
  fh: [78, 90 - f * 2], na: [121, 101], fa: [103, 90], nf: [0.25, -1], ff: [0.9, 0.2], face: 'hurt', headTurn: 1, beltSway: 0,
}));

const getup = [
  pose({ p: [84, 95], c: [70, 80], neck: [66, 69], nh: [52, 101], nfist: 'open', fh: [92, 82], na: [117, 101], fa: [105, 96], nf: [0.4, -1], ff: [1, 0], face: 'hurt', tail: { phase: 0, lift: -0.3 }, beltSway: 2 }),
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

export function handAnchor(spec, tag, frame) {
  const [side, angle, front = true] = HOLD[tag] ?? ['far', 45];
  const arm = spec[side];
  const { mid: elbow, end: wrist } = ik(arm.shoulder, arm.hand, 15, 14, arm.bend ?? 1);
  const [ux, uy] = unit(elbow, wrist);
  const pick = value => (Array.isArray(value) ? value[frame] : value);
  return { x: Math.round(wrist[0] + ux * 3.5), y: Math.round(wrist[1] + uy * 3.5), angle: pick(angle), front: pick(front) };
}

const fistAt = arm => {
  const { mid: elbow, end: wrist } = ik(arm.shoulder, arm.hand, 15, 14, arm.bend ?? 1);
  const [ux, uy] = unit(elbow, wrist);
  return [wrist[0] + ux * 3.5, wrist[1] + uy * 3.5];
};

/**
 * Where the other fighter goes, between both fists. `angle` turns their frame
 * clockwise; they are drawn behind the thrower's hands. A null angle means the
 * hands are empty on that frame.
 */
const CARRY = { grab: [null, null, 0], lift: [0, 0, 0], 'throw-body': [350, 20, null, null] };
export function carryAnchor(spec, tag, frame) {
  const angle = CARRY[tag]?.[frame];
  if (angle === null || angle === undefined) return undefined;
  const [x, y] = lerp(fistAt(spec.near), fistAt(spec.far), 0.5);
  return { x: Math.round(x), y: Math.round(y), angle, front: false };
}

/** The body point that goes on a `carry` anchor: the back when carried, the middle when flying. */
const GRIP = { carried: 9, thrown: 0 };
export function bodyGrip(spec, tag) {
  if (!(tag in GRIP)) return undefined;
  const [x, y] = lerp(spec.pelvis, spec.chest, 0.5);
  return { x: Math.round(x), y: Math.round(y + GRIP[tag]) };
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
  { name: 'knockdown', frames: knockdown, ms: [80, 120, 150] },
  { name: 'down', frames: down, ms: [400, 400] },
  { name: 'getup', frames: getup, ms: [150, 120, 100] },
  { name: 'grab', frames: grab, ms: [70, 80, 100] },
  { name: 'lift', frames: lift, ms: [100, 100, 150] },
  { name: 'throw-body', frames: throwBody, ms: [90, 80, 100, 130] },
  { name: 'carried', frames: carried, ms: [200, 200] },
  { name: 'thrown', frames: thrown, ms: [80, 80] },
  { name: 'guard', frames: guard, ms: [200, 200] },
];

export function buildSheet() {
  const columns = Math.max(...TAGS.map(t => t.frames.length));
  const sheet = new Img(columns * CELL.w, TAGS.length * CELL.h);
  const frames = [], frameTags = [];
  TAGS.forEach((tag, row) => {
    frameTags.push({ name: tag.name, from: frames.length, to: frames.length + tag.frames.length - 1, direction: 'forward' });
    tag.frames.forEach((spec, column) => {
      const x = column * CELL.w, y = row * CELL.h;
      sheet.blit(renderPose(spec), x, y);
      frames.push({
        filename: `p1 (${tag.name}) ${column}`,
        frame: { x, y, w: CELL.w, h: CELL.h },
        rotated: false, trimmed: false,
        spriteSourceSize: { x: 0, y: 0, w: CELL.w, h: CELL.h },
        sourceSize: { w: CELL.w, h: CELL.h },
        duration: tag.ms[column],
        hand: handAnchor(spec, tag.name, column),
        // JSON drops these when the frame has none.
        carry: carryAnchor(spec, tag.name, column),
        grip: bodyGrip(spec, tag.name),
      });
    });
  });
  const slice = (name, bounds) => ({ name, color: '#0000ffff', keys: [{ frame: 0, bounds }] });
  const json = {
    frames,
    meta: {
      app: 'TurenkiFight scripts/art/fighterP1.mjs',
      version: '1.0',
      image: 'p1.png',
      format: 'RGBA8888',
      size: { w: sheet.width, h: sheet.height },
      scale: '1',
      frameTags,
      slices: [
        // World anchor between the feet; HUD portrait crop; numberplate spot over a knocked out fighter.
        slice('pivot', { x: PIVOT.x, y: PIVOT.y, w: 1, h: 1 }),
        slice('portrait', { x: 46, y: 14, w: 76, h: 95 }),
        slice('ko-marker', { x: 46, y: 68, w: 1, h: 1 }),
        // Head of the lying fighter, where the knockdown stars circle.
        slice('down-head', { x: 43, y: 93, w: 1, h: 1 }),
      ],
    },
  };
  return { sheet, json };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = new URL('../../public/assets/fighters/', import.meta.url);
  mkdirSync(out, { recursive: true });
  const { sheet, json } = buildSheet();
  writeFileSync(new URL('p1.png', out), encodePng(sheet));
  writeFileSync(new URL('p1.json', out), JSON.stringify(json, null, 1) + '\n');
  console.log(`p1.png ${sheet.width}x${sheet.height}, ${json.frames.length} frames`);
}
