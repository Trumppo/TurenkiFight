// Material kit for photo-traced arena backgrounds.
//
// A layout is a Tiled JSON map (object layer drawn over a reference photo).
// Geometry and proportions come from the photo; colour and texture come from
// this file, so every arena shares one look. Deterministic, no dependencies.
import { Img, rgba } from '../pixelkit.mjs';
import { LAYERS as STATION } from '../stationBackground.mjs';

export const W = 640, H = 360;
/** Fighters' feet live between these render rows (world y 124..204 at 5/3). */
export const FEET_TOP = 207, FEET_BOTTOM = 340;

// Dusk grading shared by all arenas: mid-valued, desaturated, never pure white.
export const PALETTE = {
  ink: '#2c2a40',
  trim: { base: '#c3b6bb', light: '#d3c8c6', dark: '#998d9f' },
  roof: { base: '#47465e', light: '#5d5b76', dark: '#38374d' },
  glass: { cool: ['#8b88a3', '#6b6b8a', '#605f7e'], lit: ['#b3918c', '#c4a290', '#b3918c'], glint: '#a7a3bc' },
  wall: {
    // Each tone: base, board highlight, board seam, shadow under eaves.
    'falu-red': ['#7b505e', '#865967', '#6b4454', '#5b394b'],
    'rose-white': ['#b4a5ae', '#c3b4b8', '#a697a4', '#837892'],
    ochre: ['#9a7f6c', '#a68b76', '#86705f', '#6f5c52'],
    'sage': ['#7d857f', '#888f88', '#6e766f', '#5d645f'],
    // Brick tones: base, lit brick, mortar, shadow.
    'brick': ['#836a68', '#8d7470', '#978a8c', '#695459'],
    'sand': ['#948a83', '#9c938b', '#a49d9a', '#797079'],
    // Winter house red (TURENKI-ARENAS-2): deeper than falu, with white-framed windows drawn separately.
    'barn-red': ['#7a3b37', '#87463f', '#652e2b', '#55231f'],
  },
  door: ['#8a6660', '#75554f', '#5c423f'],
  yard: ['#8a8490', '#837e8a', '#7b7784', '#73707e', '#6b6877'],
  grass: ['#687069', '#5c645f', '#747b72'],
};

export function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map(v => (v + 0.5) / 16);
export const bayer = (x, y) => BAYER[(y & 3) * 4 + (x & 3)];

const shade = (hex, factor) => {
  const [r, g, b] = rgba(hex);
  return [r, g, b].map(v => Math.max(0, Math.min(255, Math.round(v * factor)))).concat(255);
};

/** Fill a polygon with a per-pixel colour function. */
function fillWith(img, points, colour) {
  const mask = new Img(img.width, img.height);
  mask.poly(points, '#ffffff');
  const box = bounds(points);
  for (let y = Math.max(0, box.y); y <= Math.min(img.height - 1, box.y + box.h); y++) {
    for (let x = Math.max(0, box.x); x <= Math.min(img.width - 1, box.x + box.w); x++) {
      if (mask.alpha(x, y)) img.put(x, y, colour(x, y));
    }
  }
}
const bounds = points => {
  const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
  const x = Math.round(Math.min(...xs)), y = Math.round(Math.min(...ys));
  return { x, y, w: Math.round(Math.max(...xs)) - x, h: Math.round(Math.max(...ys)) - y };
};

// 5x7 capitals, Finnish alphabet. A two-pixel row above holds the diaeresis.
const GLYPHS = {
  A: '01110 10001 10001 11111 10001 10001 10001', B: '11110 10001 11110 10001 10001 10001 11110',
  D: '11110 10001 10001 10001 10001 10001 11110', E: '11111 10000 10000 11110 10000 10000 11111',
  G: '01110 10001 10000 10111 10001 10001 01110', H: '10001 10001 10001 11111 10001 10001 10001',
  I: '111 010 010 010 010 010 111', J: '00111 00010 00010 00010 00010 10010 01100',
  K: '10001 10010 10100 11000 10100 10010 10001', L: '10000 10000 10000 10000 10000 10000 11111',
  M: '10001 11011 10101 10101 10001 10001 10001', N: '10001 11001 11001 10101 10011 10011 10001',
  O: '01110 10001 10001 10001 10001 10001 01110', P: '11110 10001 10001 11110 10000 10000 10000',
  R: '11110 10001 10001 11110 10100 10010 10001', S: '01111 10000 10000 01110 00001 00001 11110',
  T: '11111 00100 00100 00100 00100 00100 00100', U: '10001 10001 10001 10001 10001 10001 01110',
  V: '10001 10001 10001 10001 10001 01010 00100', Y: '10001 10001 01010 00100 00100 00100 00100',
  C: '01110 10001 10000 10000 10000 10001 01110', F: '11111 10000 10000 11110 10000 10000 10000',
  '0': '01110 10001 10011 10101 11001 10001 01110', '1': '010 110 010 010 010 010 111',
  '2': '01110 10001 00001 00010 00100 01000 11111', '3': '11110 00001 00001 01110 00001 00001 11110',
  '4': '00010 00110 01010 10010 11111 00010 00010', '5': '11111 10000 11110 00001 00001 10001 01110',
  '6': '00110 01000 10000 11110 10001 10001 01110', '7': '11111 00001 00010 00100 01000 01000 01000',
  '8': '01110 10001 10001 01110 10001 10001 01110', '9': '01110 10001 10001 01111 00001 00010 01100',
  '-': '000 000 000 111 000 000 000', '.': '0 0 0 0 0 0 1', ':': '0 0 1 0 0 1 0', '/': '001 001 010 010 010 100 100',
  Ä: 'A', Ö: 'O', ' ': '000 000 000 000 000 000 000',
};
const glyph = ch => {
  const g = GLYPHS[ch];
  if (!g) throw new Error(`No glyph for "${ch}"`);
  return (GLYPHS[g] ?? g).split(' ');
};
export const textWidth = string => [...string].reduce((w, ch) => w + glyph(ch)[0].length + 1, -1);
function text(img, string, x, y, colour, scale = 1) {
  for (const ch of string) {
    const rows = glyph(ch);
    const dot = (i, j) => img.rect(x + i * scale, y + j * scale, scale, scale, colour);
    rows.forEach((row, j) => [...row].forEach((c, i) => { if (c === '1') dot(i, j); }));
    if (ch === 'Ä' || ch === 'Ö') { dot(1, -2); dot(3, -2); }
    x += (rows[0].length + 1) * scale;
  }
}

/** Photo credit in the darkened foreground strip, so it travels with the image. */
function credit(img, string) {
  img.rect(3, H - 12, textWidth(string) + 6, 11, PALETTE.ink, 0.7);
  text(img, string, 6, H - 10, '#cfc4c6');
}

function weatherboard(img, points, { tone = 'falu-red', light = 1 }, rnd) {
  const ramp = PALETTE.wall[tone];
  if (!ramp) throw new Error(`Unknown wall tone "${tone}"`);
  const [base, high, seam] = ramp.map(c => shade(c, light));
  fillWith(img, points, (x, y) => (y % 5 === 4 ? seam : y % 5 === 0 ? high : rnd() < 0.012 ? seam : base));
}

/** Ribbed sheet metal: vertical ribs, a darker line every `pitch` pixels. */
function ribbed(img, points, { colour = '#6b5a52', shade = '#4d403b', pitch = 4 }) {
  fillWith(img, points, x => (x % pitch === 0 ? shade : colour));
}

/** Fresh snow: a pale tone with sparse brighter dither and a faint ripple every fourth row. */
function snow(img, points, { colour = '#cfd6df' }) {
  const base = shade(colour, 1), ripple = shade(colour, 0.94), glint = shade(colour, 1.07);
  fillWith(img, points, (x, y) => (bayer(x, y) < 0.08 ? glint : y % 4 === 3 ? ripple : base));
}

/** Winter sky: flat grey bands, lightest near the horizon. Shared by every arena that asks for it. */
function overcast() {
  const img = new Img(W, H);
  const tones = ['#8a95a3', '#98a3b1', '#a6b0bd', '#b3bcc8', '#c0c8d2'];
  for (let y = 0; y < H; y++) img.rect(0, y, W, 1, tones[Math.min(tones.length - 1, Math.floor(y / 40))]);
  return img;
}

function roof(img, points, { light = 1 }) {
  const { base, dark, light: ridge } = PALETTE.roof;
  fillWith(img, points, (x, y) => shade(x % 9 === 0 ? dark : x % 9 === 1 ? ridge : base, light));
}

function window_(img, { x, y, w, h }, { cols = 2, rows = 2, lit = false, frame, frameLight }) {
  const { trim, glass } = PALETTE;
  // Frame colours are optional: without them the window is drawn exactly as before.
  const base = frame ?? trim.base, light = frameLight ?? trim.light;
  img.rect(x - 2, y - 3, w + 4, 2, light);
  img.rect(x - 2, y - 1, w + 4, h + 3, base);
  const tones = lit ? glass.lit : glass.cool;
  for (let j = 0; j < h - 1; j++) img.rect(x, y + j, w, 1, tones[Math.min(2, Math.floor(j / h * 3))]);
  if (!lit) for (let i = 0; i < Math.min(w, h) - 4; i += 1) img.put(x + 2 + i, y + Math.min(w, h) - 4 - i, glass.glint);
  for (let c = 1; c < cols; c++) img.rect(x + Math.round(c * w / cols), y, 1, h - 1, base);
  for (let r = 1; r < rows; r++) img.rect(x, y + Math.round(r * h / (rows + 1)), w, 1, base);
  img.rect(x - 3, y + h + 2, w + 6, 2, light);
  img.rect(x - 3, y + h + 4, w + 6, 1, PALETTE.ink);
}

function door(img, box) {
  const [light, base, dark] = PALETTE.door;
  // Game scale: a traced door seen at an angle is widened so fighters could use it.
  const { y, h } = box;
  const w = Math.max(box.w, Math.round(h * 0.46));
  const x = box.x - Math.floor((w - box.w) / 2);
  img.rect(x - 2, y - 2, w + 4, h + 2, PALETTE.trim.base);
  img.rect(x, y, w, h, base);
  img.rect(x + 2, y + 3, w - 4, Math.round(h * 0.4), PALETTE.glass.cool[0]);
  img.rect(x + Math.floor(w / 2), y + 3, 1, Math.round(h * 0.4), light);
  img.rect(x + 2, y + Math.round(h * 0.55), w - 4, Math.round(h * 0.35), dark);
  img.put(x + w - 4, y + Math.round(h * 0.52), '#d9bd8c');
}

// Foliage, lit from the upper right: under-shadow, leaf mass, lit leaves.
const LEAF = { shadow: '#434d57', dark: '#55605f', mid: '#697568', light: '#828d76', tip: '#99a07e' };
/** A single leaf is a short slanted stamp, not a square. */
function leaf(img, x, y, colour, flip) {
  img.put(x, y, colour); img.put(x + 1, y, colour);
  img.put(x + (flip ? -1 : 1), y + 1, colour); img.put(x + (flip ? 0 : 2), y + 1, colour);
}
function birch(img, { x, y, w, h }, { trunk = true, ground = 200 }, rnd) {
  const cx = x + w / 2, cy = y + h / 2;
  if (trunk) {
    const top = Math.round(y + h * 0.3), base = Math.max(top, ground);
    for (let j = top; j < base; j++) {
      const wide = j > top + (base - top) * 0.55 ? 2 : 1;
      img.rect(Math.round(cx) - wide, j, wide * 2 + 1, 1, '#aba3ad');
      img.put(Math.round(cx) - wide, j, '#c4bcc0');
      img.put(Math.round(cx) + wide, j, '#847c91');
    }
    for (let j = top + 6; j < base - 2; j += 5 + Math.floor(rnd() * 8)) {
      img.rect(Math.round(cx) - 2 + Math.floor(rnd() * 3), j, 2 + Math.floor(rnd() * 2), 1, '#4f475f');
    }
    for (const [dx, from] of [[-w * 0.3, 0.45], [w * 0.28, 0.6]]) {
      img.line(Math.round(cx), Math.round(y + h * from), Math.round(cx + dx), Math.round(y + h * (from - 0.18)), '#8f8798');
    }
  }
  // Many small sprays with sky between them; lower ones hang in thin strands.
  const sprays = Math.max(4, Math.round(w * h / 120));
  const centres = Array.from({ length: sprays }, () => {
    const a = rnd() * Math.PI * 2, r = Math.pow(rnd(), 0.6);
    return [cx + Math.cos(a) * r * w * 0.46, cy + Math.sin(a) * r * h * 0.44, 4 + rnd() * 6];
  }).sort((p, q) => p[1] - q[1]);
  for (const [px, py, size] of centres) {
    for (let i = 0; i < size * 6; i++) {
      const a = rnd() * Math.PI * 2, r = Math.sqrt(rnd());
      const dx = Math.cos(a) * r * size * 1.25, dy = Math.sin(a) * r * size * 0.8;
      const lit = (dx * 0.5 - dy) / size + rnd() * 0.5 - 0.25;
      const colour = lit > 0.85 ? LEAF.tip : lit > 0.35 ? LEAF.light : lit > -0.15 ? LEAF.mid : lit > -0.6 ? LEAF.dark : LEAF.shadow;
      leaf(img, Math.round(px + dx), Math.round(py + dy), colour, rnd() < 0.5);
    }
    for (let k = 0; k < 3; k++) {
      if (rnd() < 0.45) continue;
      const sx = Math.round(px + (rnd() - 0.5) * size * 2), sy = Math.round(py + size * 0.5);
      const length = 5 + Math.floor(rnd() * 11);
      for (let j = 0; j < length; j += 3) leaf(img, sx + Math.round(Math.sin(j / 4)), sy + j, j > length - 5 ? LEAF.mid : LEAF.dark, j % 2 === 0);
    }
  }
}

// Goods are muted on purpose: stocked shelves must stay behind the fighters.
const GOODS = ['#8a6a62', '#6f8078', '#8b8263', '#6d7590', '#857386', '#9b9280', '#73836a'];

/** A shelving unit stocked in runs of the same product, like a real shop. */
function shelves(img, { x, y, w, h }, { rows = 3, bays = 1 }, rnd) {
  img.rect(x - 3, y - 3, w + 6, h + 3, '#3d414f');
  img.rect(x, y, w, h, '#54596a');
  const step = h / rows;
  for (let row = 0; row < rows; row++) {
    const top = Math.round(y + row * step), board = Math.round(y + (row + 1) * step) - 4;
    img.rect(x, top, w, 3, '#474b5b');
    for (let at = x + 2; at < x + w - 8;) {
      const colour = shade(GOODS[Math.floor(rnd() * GOODS.length)], 0.92 + rnd() * 0.16);
      const kind = Math.floor(rnd() * 3), count = 2 + Math.floor(rnd() * 4);
      const width = [5, 8, 3][kind], tall = Math.min(board - top - 3, [8, 11, 13][kind] + Math.floor(rnd() * 3));
      for (let n = 0; n < count && at + width < x + w - 1; n++) {
        if (kind === 2) {
          img.rect(at, board - tall + 4, width, tall - 4, colour);
          img.rect(at + 1, board - tall, 1, 4, colour);
        } else img.rect(at, board - tall, width, tall, colour);
        img.put(at, board - tall + (kind === 2 ? 4 : 0), '#b9b4b0', 0.6);
        img.rect(at, board - Math.ceil(tall / 2), width, 2, '#aaa49a', 0.55);
        at += width + 1;
      }
      at += 2 + Math.floor(rnd() * 3);
    }
    img.rect(x, board, w, 2, '#9b968c');
    img.rect(x, board + 2, w, 2, '#6a6764');
    for (let tag = x + 6; tag < x + w - 8; tag += 17 + Math.floor(rnd() * 9)) img.rect(tag, board + 1, 5, 2, '#c3bba6');
  }
  for (let bay = 0; bay <= bays; bay++) img.rect(x - 3 + Math.round(bay * (w + 3) / bays), y - 3, 3, h + 3, '#3d414f');
}

/** Glass-door drinks fridge with a cool glow. */
function fridge(img, { x, y, w, h }, { doors = 2, rows = 4 }, rnd) {
  img.rect(x - 4, y - 14, w + 8, h + 14, '#3b4758');
  img.rect(x - 4, y - 14, w + 8, 2, '#5d6b7c');
  img.rect(x + 4, y - 10, w - 8, 6, '#8fa6ac');
  img.rect(x, y, w, h - 8, '#7f979f');
  const step = (h - 8) / rows;
  for (let row = 0; row < rows; row++) {
    const floor = Math.round(y + (row + 1) * step) - 3;
    for (let at = x + 4; at < x + w - 6; at += 7) {
      const colour = GOODS[Math.floor(rnd() * GOODS.length)];
      img.rect(at, floor - 12, 4, 12, colour);
      img.rect(at + 1, floor - 16, 2, 4, colour);
      img.rect(at, floor - 8, 4, 3, '#b9b4a8', 0.7);
    }
    img.rect(x, floor, w, 3, '#54656f');
  }
  for (let door_ = 0; door_ < doors; door_++) {
    const left = x + Math.round(door_ * w / doors), width = Math.round(w / doors);
    img.rect(left, y, 2, h - 8, '#3b4758');
    img.rect(left + width - 7, y + Math.round(h * 0.35), 2, Math.round(h * 0.22), '#aab4bc');
    for (let i = 0; i < 26; i++) img.put(left + 8 + i, y + 34 - i, '#c5d6d8', 0.45);
  }
  img.rect(x + w - 2, y, 2, h - 8, '#3b4758');
  for (let at = x; at < x + w; at += 5) img.rect(at, y + h - 6, 2, 4, '#27313f');
}

/** Shop counter with a till and a screen. */
function counter(img, { x, y, w, h }) {
  img.rect(x, y + 6, w, h - 6, '#6f6470');
  for (let at = x + 10; at < x + w - 6; at += 16) img.rect(at, y + 9, 1, h - 11, '#60566a');
  img.rect(x - 3, y + 2, w + 6, 4, '#a0978f');
  img.rect(x - 3, y + 6, w + 6, 1, '#47414f');
  img.rect(x, y + h - 3, w, 3, '#47414f');
  const till = x + w - 34;
  img.rect(till, y - 8, 22, 10, '#39404f'); img.rect(till + 3, y - 20, 16, 11, '#39404f');
  img.rect(till + 5, y - 18, 12, 7, '#8fa6ac'); img.rect(till + 9, y - 9, 4, 2, '#39404f');
  for (let i = 0; i < 3; i++) img.rect(x + 12 + i * 8, y - 3 - (i % 2) * 2, 6, 5 + (i % 2) * 2, GOODS[(i * 2) % GOODS.length]);
}

/** A crate of produce or bottles standing by a wall. */
function crate(img, { x, y, w, h }, rnd) {
  for (let i = 0; i < w / 4; i++) img.rect(x + i * 4, y - 3 + Math.floor(rnd() * 3), 4, 4, GOODS[Math.floor(rnd() * GOODS.length)]);
  img.rect(x, y, w, h, '#7d6a5c');
  for (let row = y + 3; row < y + h; row += 5) img.rect(x, row, w, 1, '#5f5048');
  img.rect(x, y, 2, h, '#5f5048'); img.rect(x + w - 2, y, 2, h, '#5f5048');
}

/** Lamp with a dithered pool of light around it. */
function lamp(img, [cx, cy], { radius = 16, colour = '#f0cfa0' }) {
  for (let j = -radius; j <= radius; j++) for (let i = -radius; i <= radius; i++) {
    const d = Math.hypot(i, j) / radius;
    if (d < 1 && bayer(cx + i, cy + j) > d) img.put(cx + i, cy + j, colour, 0.28);
  }
  img.rect(cx - 4, cy - 6, 9, 2, PALETTE.ink);
  img.rect(cx - 3, cy - 4, 7, 8, '#e8c99a');
  img.rect(cx - 3, cy + 4, 7, 2, PALETTE.ink);
}

/** Striped awning with a scalloped edge. */
function awning(img, { x, y, w, h }, { colour = '#7b505e' }) {
  for (let at = 0; at < w; at += 12) {
    const tone = (at / 12) % 2 ? shade(colour, 1.18) : shade(colour, 1);
    const width = Math.min(12, w - at);
    img.rect(x + at, y, width, h, tone);
    img.poly([[x + at, y + h], [x + at + width, y + h], [x + at + width / 2, y + h + 5]], tone);
  }
  img.rect(x - 1, y - 2, w + 2, 2, PALETTE.trim.dark);
}

/** Brickwork in running bond: three-pixel courses, pale mortar. */
function brick(img, points, { tone = 'brick', light = 1 }, rnd) {
  const ramp = PALETTE.wall[tone];
  if (!ramp) throw new Error(`Unknown wall tone "${tone}"`);
  const [base, high, mortar, dark] = ramp.map(c => shade(c, light));
  const odd = Array.from({ length: 97 }, () => rnd());
  fillWith(img, points, (x, y) => {
    const course = Math.floor(y / 4), at = x + (course % 2) * 5;
    if (y % 4 === 3 || at % 10 === 9) return mortar;
    const pick = odd[(Math.floor(at / 10) * 13 + course * 7) % odd.length];
    return pick < 0.18 ? high : pick > 0.86 ? dark : base;
  });
}

/** Flat roof: a sheet-metal fascia with a lit lip and a shadow on the wall below. */
function flatroof(img, { x, y, w, h }) {
  const { base, dark, light } = PALETTE.roof;
  img.rect(x, y, w, h, base);
  img.rect(x, y, w, 2, light);
  for (let at = x + 14; at < x + w - 4; at += 24) img.rect(at, y + 2, 1, h - 2, dark);
  img.rect(x, y + h, w, 2, PALETTE.ink);
  img.rect(x, y + h + 2, w, 2, PALETTE.ink, 0.35);
}

/** A round wall clock; the hands stand at quarter past: recess. */
function clock(img, [cx, cy], { radius = 9 }) {
  for (let j = -radius - 2; j <= radius + 2; j++) for (let i = -radius - 2; i <= radius + 2; i++) {
    const d = Math.hypot(i, j);
    if (d <= radius + 2) img.put(cx + i, cy + j, d <= radius ? '#d3c8c6' : PALETTE.ink);
  }
  for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) img.rect(cx + dx * (radius - 2), cy + dy * (radius - 2), 1, 1, '#605f7e');
  img.line(cx, cy, cx, cy - radius + 3, PALETTE.ink);
  img.line(cx, cy, cx + radius - 2, cy, PALETTE.ink);
}

/** A bicycle rack with a bike or two left in it. */
function bikes(img, { x, y, w, h }, rnd) {
  const frames = ['#6f8078', '#8a6a62', '#6d7590', '#857386'];
  const radius = Math.round(h * 0.34), ground = y + h - radius - 1;
  const wheel = cx => {
    for (let a = 0; a < 64; a++) {
      img.put(Math.round(cx + Math.cos(a / 32 * Math.PI) * radius), Math.round(ground + Math.sin(a / 32 * Math.PI) * radius), PALETTE.ink);
    }
    img.line(cx, ground - radius + 2, cx, ground + radius - 2, '#77727f');
    img.line(cx - radius + 2, ground, cx + radius - 2, ground, '#77727f');
  };
  for (let at = x + radius; at + radius * 3 <= x + w; at += radius * 3 + 5) {
    const colour = frames[Math.floor(rnd() * frames.length)];
    const front = at + radius * 2 + 2, seat = ground - radius - 3;
    wheel(at); wheel(front);
    img.line(at, ground, at + radius, seat + 4, colour);
    img.line(at + radius, seat + 4, front - 4, seat + 4, colour);
    img.line(front - 4, seat + 4, front, ground, colour);
    img.line(at, ground, at + radius + 3, ground, colour);
    img.line(at + radius + 3, ground, front - 4, seat + 4, colour);
    img.rect(at + radius - 3, seat + 1, 6, 2, PALETTE.ink);
    img.line(front - 4, seat + 4, front - 6, seat - 1, PALETTE.ink);
    img.rect(front - 9, seat - 2, 5, 1, PALETTE.ink);
  }
  for (let at = x + 4; at < x + w - 2; at += 9) img.rect(at, y + h - 5, 1, 5, '#5f5a6c');
  img.rect(x, y + h - 5, w, 1, '#77727f');
}

/** A basketball hoop on a pole, seen from the side of the yard. */
function hoop(img, { x, y, w, h }) {
  const pole = x + w - 6;
  img.rect(pole, y + 10, 4, h - 10, '#77727f');
  img.rect(pole, y + 10, 1, h - 10, '#948e9b');
  img.rect(pole - 4, y + h - 4, 12, 4, '#47414f');
  img.rect(x + 6, y, w - 6, 26, PALETTE.trim.dark);
  img.rect(x + 8, y + 2, w - 10, 22, '#8b88a3');
  img.rect(x + w / 2 - 4, y + 11, 14, 11, '#605f7e');
  img.rect(x + w / 2 - 2, y + 13, 10, 7, '#8b88a3');
  img.rect(x, y + 22, w / 2 + 2, 2, '#8a6660');
  for (let i = 0; i < 5; i++) img.line(x + 1 + i * 5, y + 24, x + 4 + i * 4, y + 36, '#c3b6bb', 0.8);
  img.line(x + 3, y + 30, x + 20, y + 30, '#c3b6bb', 0.8);
}

/** A plank bench. */
function bench(img, { x, y, w, h }) {
  img.rect(x, y, w, 3, '#8a7568');
  img.rect(x, y + 5, w, 3, '#75625a');
  img.rect(x, y + 9, w, 3, '#8a7568');
  for (const at of [x + 3, x + w - 6]) img.rect(at, y + 3, 3, h - 3, '#47414f');
}

/**
 * A round tank: a shaded cylinder, lit from the upper left, with a domed top and a
 * ring every seven pixels. `box` is the body's width and its full height.
 */
function silo(img, { x, y, w, h }, { colour = '#8e9198' }) {
  const r = w / 2, ry = Math.round(r * 0.9), bodyTop = y + ry;
  const factor = px => {
    const u = (px - x + 0.5) / w;
    return 0.66 + 0.46 * Math.sin(Math.PI * u) + (u < 0.16 ? 0.06 : 0);
  };
  fillWith(img, [[x, bodyTop], [x + w, bodyTop], [x + w, y + h], [x, y + h]],
    (px, py) => shade(colour, factor(px) * (py % 7 === 6 ? 0.9 : 1)));
  const dome = [];
  for (let a = 0; a <= 16; a++) {
    const t = Math.PI * a / 16;
    dome.push([x + r - Math.cos(t) * r, bodyTop - Math.sin(t) * ry]);
  }
  fillWith(img, dome, px => shade(colour, factor(px) * 1.1));
  img.rect(x + w - 3, bodyTop, 1, h - ry, PALETTE.ink, 0.35);
  img.rect(x - 1, y + h, w + 2, 2, PALETTE.ink, 0.6);
}

/** Draw one traced object. `points` are already in art coordinates. */
function drawObject(img, kind, points, props, rnd) {
  const box = bounds(points);
  const { trim, roof: tile, ink } = PALETTE;
  const stroke = (colour, width, closed = false) => {
    for (let k = 0; k + (closed ? 0 : 1) < points.length; k++) {
      const [ax, ay] = points[k], [bx, by] = points[(k + 1) % points.length];
      const steep = Math.abs(by - ay) > Math.abs(bx - ax);
      for (let t = 0; t < width; t++) img.line(ax + (steep ? t : 0), ay + (steep ? 0 : t), bx + (steep ? t : 0), by + (steep ? 0 : t), colour);
    }
  };
  switch (kind) {
    case 'wall': return weatherboard(img, points, props, rnd);
    case 'ribbed': return ribbed(img, points, props);
    case 'snow': return snow(img, points, props);
    case 'brick': return brick(img, points, props, rnd);
    case 'flatroof': return flatroof(img, box);
    case 'clock': return clock(img, points[0], props);
    case 'bikes': return bikes(img, box, rnd);
    case 'hoop': return hoop(img, box);
    case 'bench': return bench(img, box);
    case 'silo': return silo(img, box, props);
    case 'roof': return roof(img, points, props);
    case 'window': return window_(img, box, props);
    case 'door': return door(img, box);
    case 'trim': stroke(trim.base, props.width ?? 3); return;
    case 'rail': stroke(props.colour ?? tile.light, props.width ?? 1); return;
    case 'chimney':
      img.rect(box.x, box.y, box.w, box.h, tile.dark);
      img.rect(box.x, box.y, Math.ceil(box.w / 3), box.h, tile.base);
      img.rect(box.x - 2, box.y, box.w + 4, 3, ink);
      return;
    case 'step':
      for (let j = 0; j < box.h; j += 3) img.rect(box.x - j, box.y + j, box.w + j * 2, 3, j % 2 ? '#5f5a6c' : '#77727f');
      return;
    case 'sign': {
      // `wrap: 'words'` breaks the text at its spaces, one line per word; then `scale` and
      // `colour` may be comma-separated lists, one entry per line (Tiled stores no arrays).
      // Single values draw exactly as before.
      const lines = props.wrap === 'words' ? String(props.text).split(' ') : String(props.text).split('|');
      const list = value => (typeof value === 'string' && value.includes(',') ? value.split(',').map(s => s.trim()) : value);
      const scaleList = list(props.scale), colourList = list(props.colour);
      const scales = lines.map((_, i) => (Array.isArray(scaleList) ? Number(scaleList[i]) : scaleList ?? 1));
      const colours = lines.map((_, i) => (Array.isArray(colourList) ? colourList[i] : colourList ?? '#efe2cf'));
      const widths = lines.map((line, i) => textWidth(line) * scales[i]);
      const width = Math.max(...widths);
      const x = Math.round(points[0][0] - width / 2), y = Math.round(points[0][1]);
      const maxScale = Math.max(...scales);
      const pad = 4 * maxScale;
      const height = scales.reduce((sum, s) => sum + 11 * s, 0) + 3 * maxScale;
      // `plain`: lettering on its own wall colour, no border (a sign that is only painted on).
      if (props.board && !props.plain) img.rect(x - pad - 2, y - pad - 2, width + pad * 2 + 4, height + pad, PALETTE.trim.dark);
      img.rect(x - pad, y - pad, width + pad * 2, height, props.board ?? PALETTE.ink);
      let top = y;
      lines.forEach((line, i) => {
        text(img, line, x + Math.round((width - widths[i]) / 2), top, colours[i], scales[i]);
        top += 11 * scales[i];
      });
      return;
    }
    case 'birch': return birch(img, box, props, rnd);
    case 'fill': img.poly(points, props.colour, props.opacity ?? 1); return;
    case 'shelves': return shelves(img, box, props, rnd);
    case 'fridge': return fridge(img, box, props, rnd);
    case 'counter': return counter(img, box);
    case 'crate': return crate(img, box, rnd);
    case 'lamp': return lamp(img, points[0], props);
    case 'awning': return awning(img, box, props);
    case 'grass':
      fillWith(img, points, (x, y) => PALETTE.grass[rnd() < 0.1 ? 2 : (x + y * 3) % 7 === 0 ? 1 : 0]);
      return;
    case 'crack':
      for (let k = 0; k + 1 < points.length; k++) img.line(...points[k], ...points[k + 1], '#615d6b', 0.55);
      return;
    case 'base':
      stroke('#4c4a5e', props.width ?? 3);
      return;
    default: throw new Error(`Unknown object type "${kind}"`);
  }
}

/** "photo:art,photo:art,..." piecewise-linear axis map, extrapolating at the ends. */
export function axisMap(spec) {
  const stops = String(spec).split(',').map(pair => pair.split(':').map(Number)).sort((a, b) => a[0] - b[0]);
  if (stops.length < 2 || stops.flat().some(Number.isNaN)) throw new Error(`Bad axis map "${spec}"`);
  return v => {
    let i = stops.findIndex(stop => v <= stop[0]);
    i = i === -1 ? stops.length - 1 : Math.max(1, i);
    const [p0, a0] = stops[i - 1], [p1, a1] = stops[i];
    return a0 + (v - p0) / (p1 - p0) * (a1 - a0);
  };
}

const properties = list => Object.fromEntries((list ?? []).map(p => [p.name, p.value]));

/** Object outline in photo coordinates. */
export function outline(o) {
  const shape = o.polygon ?? o.polyline;
  if (shape) return shape.map(p => [o.x + p.x, o.y + p.y]);
  if (o.point) return [[o.x, o.y]];
  return [[o.x, o.y], [o.x + o.width, o.y], [o.x + o.width, o.y + o.height], [o.x, o.y + o.height]];
}

function yard(groundTop, seed, tones = PALETTE.yard, verge = true) {
  const img = new Img(W, H);
  const rnd = random(seed);
  for (let y = groundTop; y < H; y++) {
    const t = (y - groundTop) / (H - groundTop) * (tones.length - 1);
    const i = Math.min(tones.length - 2, Math.floor(t)), mix = Math.max(0, Math.min(1, (t - i - 0.25) * 2));
    for (let x = 0; x < W; x++) img.put(x, y, tones[bayer(x, y) < mix ? i + 1 : i]);
  }
  // Grass verge behind the yard, then sparse grain; nothing high-contrast.
  for (let x = 0; verge && x < W; x++) {
    const depth = 7 + Math.floor(rnd() * 3);
    img.rect(x, groundTop, 1, depth, PALETTE.grass[0]);
    img.put(x, groundTop + depth, PALETTE.grass[1]);
    if (rnd() < 0.2) img.put(x, groundTop - 1, PALETTE.grass[2]);
  }
  for (let i = 0; i < 1300; i++) {
    const x = Math.floor(rnd() * W), y = groundTop + 12 + Math.floor(rnd() * (H - groundTop - 12));
    img.rect(x, y, rnd() < 0.2 ? 2 : 1, 1, rnd() < 0.5 ? '#625e6d' : '#948e9b', 0.4);
  }
  for (const [cx, cy, rx] of [[150, 252, 28], [430, 306, 40], [552, 238, 18]]) {
    for (let y = -4; y <= 4; y++) for (let x = -rx; x <= rx; x++) {
      const d = (x / rx) ** 2 + (y / 4) ** 2;
      if (d < 1 && bayer(cx + x, cy + y) > d - 0.25) if (verge) img.put(cx + x, cy + y, '#968da6', 0.4);
    }
  }
  for (let y = 346; y < H; y++) for (let x = 0; x < W; x++) if (bayer(x, y) < (y - 346) / 14) img.put(x, y, tones === PALETTE.yard ? '#585566' : tones[tones.length - 1]);
  return img;
}

function forest(seed) {
  const img = new Img(W, H);
  const rnd = random(seed);
  const spruce = (x, base, height, colour) => {
    for (let row = 0; row < height; row++) {
      const half = Math.max(0, Math.round(row / height * height * 0.27 + (row % 4 < 2 ? 1 : -1) + rnd() - 0.5));
      img.rect(x - half, base - height + row, half * 2 + 1, 1, colour);
    }
  };
  for (const [colour, base, min, extra] of [['#8d84a0', 150, 30, 36], ['#6c6a88', 178, 30, 40]]) {
    for (let x = -4; x < W + 8; x += 7 + Math.floor(rnd() * 7)) spruce(x, base, min + Math.floor(rnd() * extra), colour);
    img.rect(0, base - 2, W, 206 - base + 2, colour);
  }
  return img;
}

/**
 * Renders a layout to named layers, back to front. An optional `overrides`
 * image is composited last so hand edits survive regeneration.
 */
export function renderArena(layout, overrides) {
  const map = properties(layout.properties);
  const toX = axisMap(map.xMap), toY = axisMap(map.yMap);
  const seed = map.seed ?? 1;
  const rnd = random(seed);
  // An interior has no sky; its object layers paint the whole room.
  const outdoors = map.interior ? { sky: new Img(W, H), clouds: new Img(W, H), far: new Img(W, H) }
    : map.sky === 'overcast' ? { sky: overcast(), clouds: new Img(W, H), far: forest(seed + 1) }
    : { sky: STATION.sky(), clouds: STATION.clouds(), far: forest(seed + 1) };
  const tones = map.yard ? String(map.yard).split(',') : undefined;
  const layers = { ...outdoors, ground: yard(map.groundTop ?? 196, seed + 2, tones, !map.interior && !map.paved), building: new Img(W, H), front: new Img(W, H) };
  for (const layer of layout.layers.filter(l => l.type === 'objectgroup')) {
    const target = layers[layer.name];
    // Objects in 'ground' paint over the generated yard.
    if (!target) throw new Error(`Unknown object layer "${layer.name}"`);
    for (const o of layer.objects) {
      const points = outline(o).map(([x, y]) => [Math.round(toX(x)), Math.round(toY(y))]);
      try {
        drawObject(target, o.type || o.class, points, properties(o.properties), rnd);
      } catch (error) {
        throw new Error(`Object ${o.id} "${o.name}": ${error.message}`);
      }
    }
  }
  if (map.credit) credit(layers.front, String(map.credit));
  if (overrides) {
    if (overrides.width !== W || overrides.height !== H) throw new Error('overrides.png must be 640x360');
    layers.overrides = overrides;
  }
  return layers;
}

export function composite(layers) {
  const img = new Img(W, H);
  for (const layer of Object.values(layers)) img.blit(layer, 0, 0);
  return img;
}
