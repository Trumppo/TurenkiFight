// Arena event art: the express train, the work hall's dance line, Mesku's
// moped convoy and the school yard's recess rush. Original art, CC0, no brands.
//
//   node scripts/art/hazards.mjs
//
// writes PNGs to public/assets/hazards, one texel per render pixel, all moving
// to the left. The dance line, the mopeds and the rush have two frames.
// WARNING: this overwrites hand edits to those files.
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Img, encodePng } from './pixelkit.mjs';

const INK = '#141019';

/** A dark one pixel rim around everything drawn, so it reads against any floor. */
function outline(img) {
  const edge = [];
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
    if (img.alpha(x, y)) continue;
    if ([[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => img.alpha(x + dx, y + dy) === 255)) edge.push([x, y]);
  }
  for (const [x, y] of edge) img.put(x, y, INK);
  return img;
}

function disc(img, cx, cy, r, color) {
  for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) {
    if (x * x + y * y <= r * r + r * 0.8) img.put(cx + x, cy + y, color);
  }
}

/** A stroke `width` pixels thick. */
function limb(img, x0, y0, x1, y1, color, width = 5) {
  const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
  const half = Math.floor(width / 2);
  for (let i = 0; i <= steps; i++) {
    img.rect(Math.round(x0 + (x1 - x0) * i / steps) - half, Math.round(y0 + (y1 - y0) * i / steps) - half, width, width, color);
  }
}

// --- Train -----------------------------------------------------------------

export const TRAIN_WIDTH = 1280;
export const TRAIN_HEIGHT = 72;

function wheels(img, x, width) {
  img.rect(x + 6, 58, width - 12, 6, '#2b2732');
  for (const offset of [22, 46, width - 46, width - 22]) {
    disc(img, x + offset, 63, 7, '#3d3947');
    disc(img, x + offset, 63, 3, '#8f8a9c');
  }
}

/** The locomotive, nose to the left. */
function locomotive(img, x) {
  img.poly([[x + 4, 58], [x + 10, 30], [x + 30, 10], [x + 200, 10], [x + 200, 58]], '#a8322f');
  img.poly([[x + 4, 58], [x + 7, 44], [x + 200, 44], [x + 200, 58]], '#7d2229');
  img.rect(x + 7, 40, 193, 4, '#f1e3b8');
  img.rect(x + 34, 6, 160, 4, '#5a5566');
  img.poly([[x + 16, 30], [x + 31, 15], [x + 48, 15], [x + 48, 30]], '#bfe3ef');
  img.line(x + 30, 17, x + 24, 27, '#ffffff');
  for (let wx = 64; wx < 180; wx += 30) img.rect(x + wx, 18, 20, 13, '#3a4a63');
  img.rect(x + 5, 46, 9, 6, '#ffe9a0');
  img.rect(x + 2, 55, 14, 5, '#2b2732');
  wheels(img, x, 200);
}

function coach(img, x, lit) {
  const width = 208;
  img.rect(x, 12, width, 46, '#3f6b55');
  img.rect(x + 2, 8, width - 4, 4, '#6a7480');
  img.rect(x, 42, width, 3, '#f1e3b8');
  img.rect(x, 45, width, 13, '#2f5041');
  for (let i = 0; i < 7; i++) {
    const wx = x + 14 + i * 27;
    img.rect(wx, 18, 19, 18, '#1f2b3a');
    img.rect(wx + 2, 20, 15, 14, (i + lit) % 3 ? '#ffd98a' : '#8fb4c9');
    // A passenger here and there.
    if ((i * 5 + lit) % 4 === 0) {
      disc(img, wx + 9, 27, 3, '#4a2f33');
      img.rect(wx + 5, 30, 9, 4, '#4a2f33');
    }
  }
  img.rect(x + width - 9, 18, 6, 38, '#254034');
  wheels(img, x, width);
}

export function renderTrain() {
  const img = new Img(TRAIN_WIDTH, TRAIN_HEIGHT);
  locomotive(img, 2);
  for (let i = 0; i < 5; i++) {
    const x = 208 + i * 214;
    img.rect(x - 6, 36, 8, 16, '#2b2732');
    coach(img, x, i);
  }
  return outline(img);
}

// --- Dance line -------------------------------------------------------------

export const LETKA_WIDTH = 576;
export const LETKA_HEIGHT = 92;

const OUTFITS = [
  ['#c9503f', '#4b3a5c', '#f2bf3a'], ['#3f7fb0', '#35323f', '#6b3f2b'], ['#e2c15a', '#7a2f4a', '#3a2a26'],
  ['#57a06a', '#3c3550', '#d9d0c0'], ['#b06ab3', '#2f3c5c', '#8a5a2b'], ['#e8e2d2', '#5c2f33', '#2b2732'],
];
const SKIN = '#e9b48c';

/** One dancer facing left; `hop` lifts them and `kick` is the leg thrown forward. */
function dancer(img, x, i, hop, kick, hands = true) {
  const [shirt, legs, hair] = OUTFITS[i % OUTFITS.length];
  const ground = LETKA_HEIGHT - 4;
  const hip = ground - 28 - hop;
  if (kick) {
    limb(img, x, hip, x + 6, ground - hop - 4, legs, 7);
    limb(img, x, hip, x - 16, hip + 12, legs, 7);
    img.rect(x - 23, hip + 11, 9, 6, '#2b2732');
    img.rect(x + 2, ground - hop - 4, 10, 5, '#2b2732');
  } else {
    limb(img, x - 2, hip, x - 6, ground - hop - 4, legs, 7);
    limb(img, x + 3, hip, x + 6, ground - hop - 4, legs, 7);
    img.rect(x - 13, ground - hop - 4, 10, 5, '#2b2732');
    img.rect(x, ground - hop - 4, 10, 5, '#2b2732');
  }
  img.poly([[x - 8, hip - 24], [x + 8, hip - 24], [x + 10, hip + 4], [x - 9, hip + 4]], shirt);
  img.rect(x - 9, hip - 1, 19, 3, INK);
  disc(img, x - 1, hip - 34, 9, SKIN);
  img.rect(x - 9, hip - 44, 17, 7, hair);
  img.rect(x + 3, hip - 40, 7, 12, hair);
  img.put(x - 6, hip - 35, INK);
  img.put(x - 5, hip - 35, INK);
  if (hands) {
    // Both hands on the shoulders of the one in front.
    limb(img, x - 3, hip - 18, x - 30, hip - 20, shirt, 5);
    disc(img, x - 31, hip - 20, 3, SKIN);
  }
}

/** The one with the accordion leads the line. */
function accordionist(img, x, hop, open) {
  dancer(img, x, 5, hop, open, false);
  const hip = LETKA_HEIGHT - 32 - hop;
  const half = open ? 14 : 10;
  img.rect(x - half - 4, hip - 20, 6, 20, '#8f3332');
  img.rect(x + half - 4, hip - 20, 6, 20, '#8f3332');
  for (let i = -half + 2; i < half - 4; i += 3) {
    img.rect(x + i, hip - 18, 2, 16, '#efe7d4');
    img.rect(x + i + 2, hip - 18, 1, 16, '#4b3a5c');
  }
  disc(img, x - half - 4, hip - 8, 3, SKIN);
  disc(img, x + half + 3, hip - 8, 3, SKIN);
}

function note(img, x, y, color) {
  disc(img, x, y + 9, 3, color);
  img.rect(x + 2, y, 2, 10, color);
  img.rect(x + 3, y, 5, 3, color);
}

export function renderLetka(frame) {
  const img = new Img(LETKA_WIDTH, LETKA_HEIGHT);
  accordionist(img, 30, frame ? 6 : 0, !!frame);
  for (let i = 0; i < 10; i++) {
    const up = (i + frame) % 2 === 1;
    dancer(img, 84 + i * 50, i, up ? 7 : 0, up);
  }
  note(img, 6, frame ? 4 : 10, '#fff1b7');
  note(img, 52, frame ? 12 : 3, '#8de0ca');
  return outline(img);
}

// --- Moped convoy -------------------------------------------------------------

export const MOPED_WIDTH = 610;
export const MOPED_HEIGHT = 70;

const PAINT = ['#d8483c', '#3f8fc4', '#e8b63a', '#57a06a', '#b06ab3'];

function moped(img, x, i, frame) {
  const paint = PAINT[i % PAINT.length];
  const bob = (i + frame) % 2;
  for (const wheel of [x + 16, x + 78]) {
    disc(img, wheel, 56, 11, '#2b2732');
    disc(img, wheel, 56, 6, '#8f8a9c');
    disc(img, wheel, 56, 2, '#2b2732');
    if (frame) img.line(wheel - 6, 56, wheel + 6, 56, '#e8e4f0');
    else img.line(wheel, 50, wheel, 62, '#e8e4f0');
  }
  // Fork and handlebar at the front (left), body and seat behind.
  limb(img, x + 16, 55, x + 26, 28 + bob, '#6d6878', 4);
  img.rect(x + 20, 26 + bob, 14, 4, '#2b2732');
  img.rect(x + 17, 31 + bob, 8, 8, '#ffe9a0');
  img.poly([[x + 24, 36 + bob], [x + 42, 34 + bob], [x + 48, 50 + bob], [x + 30, 52 + bob]], paint);
  img.poly([[x + 44, 40 + bob], [x + 82, 38 + bob], [x + 90, 50 + bob], [x + 46, 52 + bob]], paint);
  img.rect(x + 46, 35 + bob, 32, 5, '#2b2732');
  img.rect(x + 40, 51 + bob, 16, 7, '#8f8a9c');
  img.rect(x + 80, 54, 16, 4, '#b9b4c4');
  // Rider, crouched forward, scarf flying behind.
  limb(img, x + 58, 36 + bob, x + 40, 46 + bob, '#35405e', 7);
  limb(img, x + 40, 46 + bob, x + 34, 55 + bob, '#35405e', 6);
  img.poly([[x + 44, 18 + bob], [x + 58, 15 + bob], [x + 66, 37 + bob], [x + 52, 39 + bob]], '#4d4560');
  limb(img, x + 49, 22 + bob, x + 30, 29 + bob, '#4d4560', 5);
  disc(img, x + 30, 29 + bob, 3, SKIN);
  disc(img, x + 45, 12 + bob, 9, paint);
  img.rect(x + 35, 11 + bob, 9, 6, '#bfe3ef');
  img.rect(x + 40, 17 + bob, 6, 4, SKIN);
  limb(img, x + 54, 19 + bob, x + 74, (frame ? 15 : 21) + bob, '#f1e3b8', 4);
  // Exhaust puffs.
  disc(img, x + 102, frame ? 52 : 55, 4, [200, 196, 210, 180]);
  disc(img, x + 111, frame ? 50 : 52, 3, [200, 196, 210, 120]);
}

export function renderMopeds(frame) {
  const img = new Img(MOPED_WIDTH, MOPED_HEIGHT);
  for (let i = 0; i < 5; i++) moped(img, 4 + i * 122, i, frame);
  return outline(img);
}

// --- Recess rush ---------------------------------------------------------------

export const RUSH_WIDTH = 540;
export const RUSH_HEIGHT = 80;

const BAGS = ['#d8483c', '#3f8fc4', '#57a06a', '#e8b63a', '#4b3a5c', '#b06ab3'];

/** A cartoon pupil running to the left, backpack bouncing. No face beyond an eye. */
function runner(img, x, i, stride, ground) {
  const [shirt, legs, hair] = OUTFITS[(i * 5 + 2) % OUTFITS.length];
  const bob = stride ? 3 : 0;
  const hip = ground - 22 - bob;
  if (stride) {
    limb(img, x, hip, x - 12, hip + 11, legs, 6);
    limb(img, x - 12, hip + 11, x - 15, ground - 3, legs, 5);
    limb(img, x + 3, hip, x + 14, hip + 10, legs, 6);
    limb(img, x + 14, hip + 10, x + 22, hip + 8, legs, 5);
    img.rect(x - 22, ground - 3, 9, 5, '#2b2732');
    img.rect(x + 21, hip + 4, 6, 7, '#2b2732');
  } else {
    limb(img, x, hip, x - 5, ground - 3, legs, 6);
    limb(img, x + 3, hip, x + 9, hip + 12, legs, 6);
    limb(img, x + 9, hip + 12, x + 6, ground - 6, legs, 5);
    img.rect(x - 12, ground - 3, 9, 5, '#2b2732');
    img.rect(x + 3, ground - 7, 9, 5, '#2b2732');
  }
  // Torso leaning into the run.
  img.poly([[x - 12, hip - 19], [x + 4, hip - 21], [x + 9, hip + 2], [x - 5, hip + 3]], shirt);
  // Backpack behind.
  const bag = BAGS[i % BAGS.length];
  img.rect(x + 4, hip - 20 + (stride ? 0 : 2), 11, 16, bag);
  img.rect(x + 6, hip - 11 + (stride ? 0 : 2), 8, 1, INK);
  disc(img, x - 9, hip - 29, 8, SKIN);
  img.rect(x - 14, hip - 38, 14, 6, hair);
  img.rect(x - 3, hip - 34, 6, 9, hair);
  img.put(x - 13, hip - 30, INK);
  img.put(x - 12, hip - 30, INK);
  // Arms pumping.
  limb(img, x - 5, hip - 15, stride ? x - 19 : x + 6, stride ? hip - 9 : hip - 5, shirt, 4);
  disc(img, stride ? x - 20 : x + 7, stride ? hip - 9 : hip - 4, 2, SKIN);
}

export function renderRush(frame) {
  const img = new Img(RUSH_WIDTH, RUSH_HEIGHT);
  const ground = RUSH_HEIGHT - 4;
  // Two loose rows, the far one first, so the crowd has depth.
  for (let i = 0; i < 9; i++) runner(img, 66 + i * 54, i + 3, (i + frame) % 2 === 0, ground - 11);
  for (let i = 0; i < 10; i++) runner(img, 28 + i * 52, i, (i + frame) % 2 === 1, ground - (i % 3));
  // Dust kicked up behind.
  for (let i = 0; i < 8; i++) disc(img, 44 + i * 63 + (frame ? 5 : 0), ground - 1 - ((i + frame) % 3), 3 - (i % 2), [200, 196, 210, 150]);
  return outline(img);
}

// --- Beet wagons ------------------------------------------------------------------
// A shunting engine leads, nose to the left, and three open wagons follow it loaded
// with sugar beet. Drawn facing left; the wheels sit on the bottom row.
export const BEET_WIDTH = 576;
export const BEET_HEIGHT = 56;

const ENGINE = '#b8863a', ENGINE_DARK = '#5e4420', STEEL = '#5d5868', STEEL_DARK = '#3f3a48', IRON = '#2f2a36';
const BEET = ['#e2d3ae', '#cdb892', '#b59d74'], LEAF = '#5f7d4c';

function engine(img, x) {
  // Bonnet with a grille at the nose, cab behind it, white stripe along the side.
  img.poly([[x, 32], [x + 8, 26], [x + 58, 26], [x + 58, 48], [x, 48]], ENGINE);
  img.rect(x + 9, 30, 9, 14, ENGINE_DARK);
  for (let i = 0; i < 3; i++) img.rect(x + 11 + i * 3, 31, 1, 12, '#8a6230');
  img.rect(x + 58, 10, 54, 38, ENGINE);
  img.rect(x + 54, 8, 62, 4, ENGINE_DARK);
  img.rect(x + 64, 16, 42, 10, '#8fb4c9');
  img.rect(x + 64, 16, 42, 1, ENGINE_DARK);
  img.rect(x + 74, 16, 1, 10, ENGINE_DARK);
  img.rect(x, 37, 112, 2, '#f1e3b8');
  img.rect(x - 4, 38, 4, 4, IRON);
  img.rect(x, 46, 114, 6, IRON);
  for (const wx of [x + 20, x + 44, x + 92, x + 106]) disc(img, wx, 48, 6, IRON);
  for (const wx of [x + 20, x + 44, x + 92, x + 106]) disc(img, wx, 48, 3, '#7d7889');
}

function beetWagon(img, left) {
  const width = 138;
  img.rect(left, 30, width, 20, STEEL);
  img.rect(left, 30, width, 2, STEEL_DARK);
  for (let x = left + 12; x < left + width - 4; x += 12) img.rect(x, 32, 1, 18, STEEL_DARK);
  // Beet heaped above the rim: tan roots with a few leaves poking out.
  for (let x = left + 6; x < left + width - 4; x += 9) {
    const shade = BEET[(x * 7 + left) % BEET.length];
    const step = (x - left) / 9;
    // Every other root sits a pixel higher, so the heap does not read as a fringe.
    const cy = step % 2 ? 27 : 25;
    disc(img, x, cy, 6, shade);
    if (step % 3 === 0) img.rect(x - 1, cy - 8, 3, 3, LEAF);
    if (step % 4 === 1) img.put(x + 2, cy - 9, LEAF);
  }
  for (const wx of [left + 20, left + 118]) disc(img, wx, 48, 6, IRON);
  for (const wx of [left + 20, left + 118]) disc(img, wx, 48, 3, '#7d7889');
  img.rect(left + width, 40, 4, 3, IRON);
}

export function renderBeetWagons() {
  const img = new Img(BEET_WIDTH, BEET_HEIGHT);
  engine(img, 4);
  for (const left of [124, 270, 416]) beetWagon(img, left);
  return outline(img);
}

export function renderHazardArt() {
  return {
    'train.png': renderTrain(),
    'letka-a.png': renderLetka(0),
    'letka-b.png': renderLetka(1),
    'mopeds-a.png': renderMopeds(0),
    'mopeds-b.png': renderMopeds(1),
    'rush-a.png': renderRush(0),
    'rush-b.png': renderRush(1),
    'beet-wagons.png': renderBeetWagons(),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const directory = fileURLToPath(new URL('../../public/assets/hazards/', import.meta.url));
  mkdirSync(directory, { recursive: true });
  for (const [name, img] of Object.entries(renderHazardArt())) {
    writeFileSync(resolve(directory, name), encodePng(img));
    console.log(`${name} ${img.width}x${img.height}`);
  }
}
