// Layered pixel backdrop for the Turenki station arena. Original art, CC0.
//
//   node scripts/art/stationBackground.mjs
//
// writes public/assets/station/pixel/{sky,clouds,far,station,platform}.png at
// 640x360, one texel per render pixel. WARNING: overwrites hand edits.
//
// Colour rule: everything behind the walkable area stays mid-valued and
// desaturated, so saturated, ink-outlined fighters are always the loudest thing.
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Img, encodePng, rgba } from './pixelkit.mjs';

const W = 640, H = 360;
/** Top of the walkable platform; matches the previous backdrop (art row 103 of 180). */
const GROUND = 206;

function random(seed) {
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
const bayer = (x, y) => BAYER[(y & 3) * 4 + (x & 3)];

/** Vertical gradient through `stops`, ordered-dithered between neighbours. */
function ramp(img, x0, y0, w, h, stops) {
  for (let y = y0; y < y0 + h; y++) {
    const t = (y - y0) / Math.max(1, h - 1) * (stops.length - 1);
    const i = Math.min(stops.length - 2, Math.floor(t)), f = t - i;
    // Widen the flat bands: dither only near the boundary between two tones.
    const mix = Math.max(0, Math.min(1, (f - 0.25) * 2));
    for (let x = x0; x < x0 + w; x++) img.put(x, y, stops[bayer(x, y) < mix ? i + 1 : i]);
  }
}

function sky() {
  const img = new Img(W, H);
  ramp(img, 0, 0, W, GROUND, ['#55628c', '#6a719a', '#8682a2', '#a892a3', '#c4a2a0', '#d8b59f']);
  img.rect(0, GROUND, W, H - GROUND, '#77737e');
  const rnd = random(11);
  for (let i = 0; i < 28; i++) img.put(Math.floor(rnd() * W), Math.floor(rnd() * 46), '#c9c6e0', 0.55);
  return img;
}

function clouds() {
  const img = new Img(W, H);
  const rnd = random(23);
  // Evening stratus: a few long, thin, ragged bands stacked on each other.
  const bank = (cx, cy, length, body, light, under) => {
    const cells = new Set();
    for (let band = 0; band < 7; band++) {
      const y0 = cy - band * 3 + Math.floor(rnd() * 2);
      const width = length * (1 - band / 8) * (0.55 + rnd() * 0.45);
      const x0 = cx - width / 2 + (rnd() - 0.5) * length * 0.35;
      for (let j = 0; j < 4; j++) {
        const inset = [7, 1, 0, 9][j] + Math.floor(rnd() * 6);
        for (let x = Math.floor(x0 + inset); x < x0 + width - inset; x++) cells.add(`${x},${y0 - j}`);
      }
    }
    for (const cell of cells) {
      const [x, y] = cell.split(',').map(Number);
      const tone = !cells.has(`${x},${y - 2}`) ? light : !cells.has(`${x},${y + 2}`) ? under : body;
      // The layer repeats every 640 px, so wrap instead of clipping.
      img.put(((x % W) + W) % W, y, tone);
    }
  };
  bank(96, 78, 150, '#998ba9', '#bea3b0', '#847da3');
  bank(356, 50, 100, '#8a85a8', '#a69cb5', '#787aa0');
  bank(540, 112, 190, '#bd9fa8', '#dfbcae', '#a78fa6');
  bank(268, 132, 110, '#b59ca9', '#d3b4ae', '#a08da6');
  return img;
}

function spruce(img, x, base, height, color, rnd) {
  img.rect(x, base - 3, 1, 3, color);
  for (let row = 0; row < height; row++) {
    const t = row / height;
    const half = Math.max(0, Math.round(t * height * 0.27 + (row % 4 < 2 ? 1 : -1) + rnd() - 0.5));
    img.rect(x - half, base - height + row, half * 2 + 1, 1, color);
  }
}

function far() {
  const img = new Img(W, H);
  const rnd = random(5);
  // Two rows of forest, the farther one hazier.
  for (let x = -4; x < W + 8; x += 7 + Math.floor(rnd() * 5)) spruce(img, x, 176, 18 + Math.floor(rnd() * 24), '#8d84a0', rnd);
  img.rect(0, 174, W, GROUND - 174, '#8d84a0');
  for (let x = -6; x < W + 8; x += 9 + Math.floor(rnd() * 8)) spruce(img, x, 192, 20 + Math.floor(rnd() * 34), '#6c6a88', rnd);
  img.rect(0, 190, W, GROUND - 190, '#6c6a88');
  // Electrification masts and wires behind the station.
  for (const x of [452, 612]) {
    img.rect(x, 96, 2, 110, '#565572');
    img.rect(x - 16, 112, 18, 1, '#565572');
    img.line(x, 98, x - 16, 112, '#565572');
    img.rect(x - 16, 112, 1, 8, '#565572');
  }
  for (let x = 0; x < W; x++) {
    img.put(x, Math.round(119 + Math.sin(((x - 436) % 160) / 160 * Math.PI) ** 2 * 3), '#5f5d7a', 0.85);
    img.put(x, 104, '#5f5d7a', 0.55);
  }
  return img;
}

const FONT = {
  T: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '..#..'],
  U: ['#...#', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  R: ['####.', '#...#', '#...#', '####.', '#.#..', '#..#.', '#...#'],
  E: ['#####', '#....', '#....', '####.', '#....', '#....', '#####'],
  N: ['#...#', '##..#', '##..#', '#.#.#', '#..##', '#..##', '#...#'],
  K: ['#...#', '#..#.', '#.#..', '##...', '#.#..', '#..#.', '#...#'],
  I: ['###', '.#.', '.#.', '.#.', '.#.', '.#.', '###'],
};
function text(img, string, x, y, color, scale = 1, spacing = 1) {
  for (const ch of string) {
    const glyph = FONT[ch];
    glyph.forEach((row, j) => [...row].forEach((c, i) => {
      if (c === '#') img.rect(x + i * scale, y + j * scale, scale, scale, color);
    }));
    x += (glyph[0].length + spacing) * scale;
  }
  return x;
}
const textWidth = (string, scale, spacing = 1) => [...string].reduce((w, ch) => w + (FONT[ch][0].length + spacing) * scale, -spacing * scale);

// Dusk on nearly white siding: pale dusty rose, never pure white behind the action.
const WALL = { base: '#b4a5ae', light: '#c3b4b8', dark: '#9b8d9e', seam: '#a697a4', shade: '#837892' };
const TRIM = { base: '#d3c8c6', light: '#e2d8d1', dark: '#a99daa' };
const ROOF = { base: '#4b4a63', light: '#62607b', dark: '#3a394f', ink: '#2c2a40' };

function siding(img, x, y, w, h, seed) {
  const rnd = random(seed);
  img.rect(x, y, w, h, WALL.base);
  for (let row = y; row < y + h; row += 6) {
    img.rect(x, row, w, 1, WALL.light);
    img.rect(x, row + 5, w, 1, WALL.seam);
    for (let i = 0; i < w / 90; i++) img.rect(x + Math.floor(rnd() * w), row + 1, 1, 4, WALL.seam);
  }
}

function sashWindow(img, x, y, w, h, lit) {
  img.rect(x - 4, y - 6, w + 8, 3, TRIM.light);
  img.rect(x - 2, y - 3, w + 4, 2, TRIM.dark);
  img.rect(x - 3, y - 1, w + 6, h + 4, TRIM.base);
  ramp(img, x, y + 1, w, h, lit ? ['#b3918c', '#c4a290', '#b3918c'] : ['#8b88a3', '#6b6b8a', '#605f7e']);
  if (!lit) {
    for (let i = 0; i < 9; i++) img.put(x + 3 + i, y + 12 - i, '#a7a3bc');
    for (let i = 0; i < 5; i++) img.put(x + 3 + i, y + 17 - i, '#a7a3bc');
  }
  img.rect(x + Math.floor(w / 2), y + 1, 2, h, TRIM.base);
  img.rect(x, y + 1 + Math.floor(h * 0.36), w, 2, TRIM.base);
  img.rect(x, y + 1, w, 1, '#57546f');
  img.rect(x - 4, y + h + 3, w + 8, 3, TRIM.light);
  img.rect(x - 4, y + h + 6, w + 8, 1, WALL.shade);
}

function roof(img, points, rows) {
  img.poly(points, ROOF.base);
  const [minY, maxY] = rows;
  for (let y = minY; y < maxY; y += 5) {
    for (let x = 0; x < W; x++) {
      if (img.alpha(x, y) && img.get(x, y)[0] === rgba(ROOF.base)[0]) {
        img.put(x, y, ROOF.dark);
        if ((x + (Math.floor(y / 5) % 2) * 6) % 12 === 0) img.rect(x, y + 1, 1, 4, ROOF.dark);
      }
    }
  }
}

function station() {
  const img = new Img(W, H);
  // ---- main house
  roof(img, [[22, 98], [52, 72], [356, 72], [388, 98]], [76, 98]);
  img.rect(52, 70, 305, 3, ROOF.light);
  for (const x of [96, 300]) { // chimneys
    img.rect(x, 56, 12, 18, '#86707f');
    img.rect(x - 2, 54, 16, 3, ROOF.ink);
    img.rect(x + 9, 57, 3, 16, '#6c596c');
  }
  siding(img, 32, 101, 346, 101, 31);
  img.rect(22, 98, 366, 3, TRIM.light);
  img.rect(24, 101, 362, 3, TRIM.dark);
  img.rect(32, 104, 346, 3, WALL.shade);
  // Cross gable with its round attic window.
  roof(img, [[150, 100], [205, 48], [260, 100]], [52, 100]);
  img.poly([[161, 101], [205, 60], [249, 101]], WALL.base);
  for (let y = 68; y < 100; y += 6) {
    const half = Math.floor((y - 60) * 1.07) - 2;
    img.rect(205 - half, y, half * 2, 1, WALL.seam);
  }
  img.line(150, 99, 205, 48, TRIM.light); img.line(150, 100, 205, 49, TRIM.base); img.line(150, 101, 205, 50, TRIM.dark);
  img.line(205, 48, 260, 99, TRIM.light); img.line(205, 49, 260, 100, TRIM.base); img.line(205, 50, 260, 101, TRIM.dark);
  img.rect(204, 40, 2, 9, ROOF.ink); img.rect(203, 38, 4, 3, ROOF.ink);
  for (let y = -10; y <= 10; y++) for (let x = -10; x <= 10; x++) {
    const d = Math.hypot(x, y);
    if (d <= 10) img.put(205 + x, 83 + y, d > 7.4 ? TRIM.light : x === 0 || y === 0 ? TRIM.base : '#6b6b8a');
  }
  img.rect(32, 101, 6, 105, TRIM.base); img.rect(37, 101, 1, 105, TRIM.dark);
  img.rect(372, 101, 6, 105, TRIM.base); img.rect(372, 101, 1, 105, TRIM.dark);
  for (const [x, lit] of [[52, false], [96, true], [288, false], [332, false]]) sashWindow(img, x, 132, 26, 42, lit);
  // Double door under the canopy.
  img.rect(180, 134, 50, 68, TRIM.base);
  img.rect(183, 137, 44, 65, '#6d6076');
  img.rect(204, 137, 2, 65, '#57495f');
  for (const x of [187, 209]) {
    img.rect(x, 142, 14, 20, '#8b86a0'); img.rect(x, 142, 14, 1, '#57495f');
    img.rect(x, 168, 14, 28, '#77687e'); img.rect(x, 168, 14, 1, '#57495f');
  }
  img.rect(200, 170, 2, 3, '#d9bd8c'); img.rect(208, 170, 2, 3, '#d9bd8c');
  sashWindow(img, 142, 140, 20, 36, false);
  sashWindow(img, 248, 140, 20, 36, true);
  img.rect(32, 190, 346, 1, WALL.light);
  img.rect(32, 196, 346, 10, '#6f687f');
  for (let x = 40; x < 376; x += 22) img.rect(x, 197, 1, 9, '#5f586f');
  img.rect(32, 196, 346, 1, '#8b8499');
  // Platform canopy on slender white columns, carrying the station name.
  img.rect(132, 108, 146, 3, ROOF.light);
  img.rect(128, 111, 154, 6, ROOF.base);
  img.rect(128, 117, 154, 2, ROOF.ink);
  for (let x = 130; x < 280; x += 8) img.poly([[x, 119], [x + 8, 119], [x + 4, 124]], TRIM.dark);
  for (const x of [134, 172, 236, 272]) {
    img.rect(x, 119, 4, 87, TRIM.base); img.rect(x + 3, 119, 1, 87, TRIM.dark);
    img.line(x, 134, x - 8, 119, TRIM.dark); img.line(x + 3, 134, x + 11, 119, TRIM.dark);
    img.rect(x - 1, 200, 6, 6, '#6f687f');
  }
  const signWidth = textWidth('TURENKI', 2, 2) + 16;
  const sx = 205 - Math.floor(signWidth / 2);
  img.rect(sx - 2, 90, signWidth + 4, 22, TRIM.light);
  img.rect(sx, 92, signWidth, 18, '#34334d');
  text(img, 'TURENKI', sx + 8, 94, '#efe2cf', 2, 2);
  // Wall clock and a timetable case.
  for (let y = -9; y <= 9; y++) for (let x = -9; x <= 9; x++) {
    const d = Math.hypot(x, y);
    if (d <= 9) img.put(357 + x, 117 + y, d > 7 ? ROOF.ink : '#d8cfc4');
  }
  img.line(357, 117, 357, 112, ROOF.ink); img.line(357, 117, 361, 119, ROOF.ink);
  img.rect(116, 146, 14, 20, TRIM.dark); img.rect(118, 148, 10, 16, '#cdc2b4');
  for (let y = 151; y < 162; y += 3) img.rect(119, y, 8, 1, '#8d8294');

  // ---- wooden outbuilding on the right
  roof(img, [[470, 150], [490, 132], [606, 132], [628, 150]], [136, 150]);
  img.rect(490, 130, 117, 2, ROOF.light);
  img.rect(478, 150, 142, 52, '#8f6f7c');
  for (let x = 484; x < 620; x += 7) img.rect(x, 150, 1, 52, '#7e6070');
  img.rect(470, 150, 158, 3, TRIM.base);
  img.rect(478, 153, 142, 2, '#6f5468');
  for (const x of [492, 586]) sashWindow(img, x, 168, 18, 20, false);
  img.rect(532, 164, 30, 38, TRIM.dark); img.rect(535, 167, 24, 35, '#6b4f64');
  img.line(535, 167, 558, 201, '#7e6070'); img.line(558, 167, 535, 201, '#7e6070');
  img.rect(478, 196, 142, 10, '#6f687f');

  // ---- birches between the buildings
  const rnd = random(41);
  for (const [x, top] of [[404, 112], [426, 130], [636, 120]]) {
    for (let i = 0; i < 260; i++) {
      const a = rnd() * Math.PI * 2, r = Math.sqrt(rnd());
      const lx = Math.round(x + Math.cos(a) * r * 17), ly = Math.round(top + 16 + Math.sin(a) * r * 28);
      img.rect(lx, ly, 3, 2, ly < top + 6 + rnd() * 14 ? '#9aa08f' : ly > top + 30 ? '#666d78' : '#7f8a82');
    }
    img.rect(x - 1, top + 14, 4, GROUND - top - 14, '#c6bcc0');
    img.rect(x + 2, top + 14, 1, GROUND - top - 14, '#938a9c');
    for (let y = top + 20; y < GROUND - 4; y += 6 + Math.floor(rnd() * 6)) img.rect(x - 1, y, 2 + Math.floor(rnd() * 2), 1, '#59516a');
  }
  // ---- platform furniture: gas-lamp style posts and a bench
  for (const x of [12, 452]) {
    img.rect(x, 120, 3, 86, '#4f4d68');
    img.rect(x - 2, 196, 7, 10, '#4f4d68');
    img.rect(x - 4, 108, 11, 12, '#4f4d68');
    img.rect(x - 2, 110, 7, 8, '#e8c99a');
    img.rect(x - 5, 106, 13, 3, ROOF.ink);
    for (let j = -12; j <= 12; j++) for (let i = -12; i <= 12; i++) {
      const d = Math.hypot(i, j);
      if (d < 12 && d > 6 && bayer(x + i, j) > d / 13) img.put(x + 1 + i, 114 + j, '#f0cfa0', 0.3);
    }
  }
  img.rect(392, 184, 46, 4, '#7d6675'); img.rect(392, 190, 46, 4, '#7d6675');
  img.rect(392, 196, 46, 3, '#98808a');
  for (const x of [394, 434]) img.rect(x, 184, 2, 22, '#4f4d68');
  return img;
}

function platform() {
  const img = new Img(W, H);
  const rnd = random(97);
  ramp(img, 0, GROUND, W, H - GROUND, ['#8a8490', '#837e8a', '#7b7784', '#73707e', '#6b6877']);
  // Painted kerb where the walkable area begins.
  img.rect(0, GROUND, W, 2, '#d5c3a2');
  img.rect(0, GROUND + 2, W, 2, '#b3a18c');
  img.rect(0, GROUND + 4, W, 3, '#5f5a6c');
  // Paving in one-point perspective: seams fan out from above the platform.
  const seams = [222, 244, 272, 308, 350];
  for (const y of seams) {
    img.rect(0, y, W, 1, '#66626f', 0.55);
    img.rect(0, y + 1, W, 1, '#9a94a0', 0.3);
  }
  const vx = 320, vy = 40;
  let previous = GROUND + 7;
  seams.concat(H).forEach((y, row) => {
    for (let k = -12; k <= 12; k++) {
      const atY = yy => Math.round(vx + (k + (row % 2) * 0.5) * 62 * (yy - vy) / (270 - vy));
      for (let yy = previous; yy < y; yy++) img.put(atY(yy), yy, '#66626f', 0.35);
    }
    previous = y + 2;
  });
  // Grain, pebbles and a few wet patches that pick up the sky.
  for (let i = 0; i < 1500; i++) {
    const x = Math.floor(rnd() * W), y = GROUND + 8 + Math.floor(rnd() * (H - GROUND - 8));
    img.rect(x, y, rnd() < 0.2 ? 2 : 1, 1, rnd() < 0.5 ? '#625e6d' : '#9b95a2', 0.45);
  }
  for (const [cx, cy, rx] of [[118, 258, 30], [452, 318, 46], [560, 236, 22]]) {
    for (let y = -5; y <= 5; y++) for (let x = -rx; x <= rx; x++) {
      const d = (x / rx) ** 2 + (y / 5) ** 2;
      if (d < 1 && bayer(cx + x, cy + y) > d - 0.25) img.put(cx + x, cy + y, '#968da6', 0.45);
    }
  }
  // Snow-pale drift along the kerb and a darker foreground to frame the fight.
  for (let x = 0; x < W; x++) if (rnd() < 0.35) img.put(x, GROUND + 7, '#aaa4b2', 0.7);
  for (let y = 346; y < H; y++) for (let x = 0; x < W; x++) if (bayer(x, y) < (y - 346) / 14) img.put(x, y, '#585566');
  return img;
}

export const LAYERS = { sky, clouds, far, station, platform };

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = new URL('../../public/assets/station/pixel/', import.meta.url);
  mkdirSync(out, { recursive: true });
  for (const [name, draw] of Object.entries(LAYERS)) writeFileSync(new URL(`${name}.png`, out), encodePng(draw()));
  console.log('station layers written');
}
