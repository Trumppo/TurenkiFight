// Item sheet: the throwable bottle. Original art, CC0, no brands.
//
//   node scripts/art/items.mjs
//
// writes public/assets/items/items.png and items.json (Aseprite JSON, array
// form). Each frame carries its `grip` pivot: the pixel that is placed in the
// hand (held), or the point the frame is positioned by (other tags).
// Tags are `<item>:<state>`. WARNING: this overwrites hand edits to items.png.
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Img, encodePng } from './pixelkit.mjs';

export const CELL = 48;
const CENTRE = { x: CELL / 2, y: CELL / 2 };
const INK = '#0f1f24';
// Darkest first.
const GLASS = ['#1d5750', '#2f8474', '#57b294', '#b4f0d2'];
const CAP = ['#8f3332', '#c9503f', '#f17358', '#ffab8a'];
const LABEL = ['#a8894f', '#d6b76b', '#ffe39a', '#fff4cf'];

/** Half width of the bottle `t` pixels from the grip towards its base; null outside. */
function halfWidth(t) {
  if (t < -6 || t > 20) return null;
  if (t < -3.5) return 2.2; // cap
  if (t < 8) return 1.7; // neck: the fist covers its lower half
  if (t < 11) return 1.7 + (t - 8) / 3 * 2.5; // shoulder
  return t > 19 ? 3.4 : 4.2; // body
}
/** Distance from the grip to the middle of the bottle, the point it spins around. */
const MIDDLE = 7;

const LIGHT = [0.62, -0.78];

/** Bottle with its grip at (gx, gy), pointing `angle` degrees clockwise from up. */
function bottle(img, gx, gy, angle) {
  const rad = angle * Math.PI / 180;
  const axis = [Math.sin(rad), -Math.cos(rad)], side = [Math.cos(rad), Math.sin(rad)];
  const filled = [];
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
    const dx = x + 0.5 - gx, dy = y + 0.5 - gy;
    const t = dx * axis[0] + dy * axis[1], s = dx * side[0] + dy * side[1];
    const hw = halfWidth(t);
    if (hw === null || Math.abs(s) > hw) continue;
    const across = s / hw;
    const lit = across * (side[0] * LIGHT[0] + side[1] * LIGHT[1]);
    let tone = lit > 0.45 ? 2 : lit < -0.4 ? 0 : 1;
    const ramp = t < -3.5 ? CAP : t >= 12.5 && t < 17 ? LABEL : GLASS;
    if (ramp !== GLASS) tone = Math.min(2, tone + 1);
    // One hard highlight down the lit side of the glass.
    const glint = ramp === GLASS && lit > 0.3 && lit < 0.75 && t > 5 && t < 18.5 && !(t > 11 && t < 12.5);
    filled.push([x, y, ramp[glint ? 3 : tone]]);
  }
  for (const [x, y] of filled) for (const [ox, oy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) img.put(x + ox, y + oy, INK);
  for (const [x, y, color] of filled) img.put(x, y, color);
}

function frame(draw, grip = CENTRE) {
  const img = new Img(CELL, CELL);
  draw(img);
  return { img, grip };
}

const turns = [0, 45, 90, 135, 180, 225, 270, 315];
/** Held: one rotation per 45 degrees, always around the grip. */
const held = turns.map(angle => frame(img => bottle(img, CENTRE.x, CENTRE.y, angle)));
/** Spinning: the same rotations around the middle of the bottle. */
const spin = turns.map(angle => frame(img => {
  const rad = angle * Math.PI / 180;
  bottle(img, CENTRE.x - Math.sin(rad) * MIDDLE, CENTRE.y + Math.cos(rad) * MIDDLE, angle);
}));
/** Lying on the floor, neck to the right. */
const ground = [frame(img => bottle(img, CENTRE.x + MIDDLE, CENTRE.y, 270))];

// Shards fly out from the point of impact: direction, speed, shape.
const SHARDS = [
  [-1.0, -0.9, 'big'], [-0.4, -1.3, 'small'], [0.5, -1.2, 'big'], [1.2, -0.7, 'small'],
  [-1.3, -0.1, 'small'], [1.3, 0.1, 'big'], [-0.7, 0.5, 'small'], [0.8, 0.6, 'small'], [0.1, -0.5, 'label'],
];
function shatter(step) {
  return frame(img => {
    const travel = [4, 10, 15, 18][step];
    if (step === 0) {
      // Impact flash.
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
        const length = dx && dy ? 5 : 8;
        for (let i = 2; i <= length; i++) img.put(CENTRE.x + dx * i, CENTRE.y + dy * i, i < 4 ? '#ffffff' : '#fff1b7');
      }
      img.rect(CENTRE.x - 2, CENTRE.y - 2, 5, 5, '#ffffff');
    }
    SHARDS.forEach(([dx, dy, shape], i) => {
      if (step === 3 && i % 2) return;
      const x = Math.round(CENTRE.x + dx * travel);
      // Gravity pulls the later frames down.
      const y = Math.round(CENTRE.y + dy * travel + [0, 0.5, 5, 11][step]);
      const color = shape === 'label' ? LABEL[2] : GLASS[1 + (i % 2)];
      const cells = shape === 'small' || step === 3 ? [[0, 0], [1, 0], [0, 1]] : [[0, 0], [1, 0], [1, 1], [2, 1], [0, -1], [0, 1], [2, 2]];
      for (const [cx, cy] of cells) for (const [ox, oy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) img.put(x + cx + ox, y + cy + oy, INK);
      for (const [cx, cy] of cells) img.put(x + cx, y + cy, color);
      img.put(x, y, GLASS[3]);
    });
    // Splash.
    if (step < 3) for (let i = 0; i < 10; i++) {
      const a = i / 10 * Math.PI * 2 + 0.3;
      img.put(Math.round(CENTRE.x + Math.cos(a) * travel * 0.8), Math.round(CENTRE.y + Math.sin(a) * travel * 0.6 + step * 2), '#c4f5de', 0.85);
    }
  });
}

export const TAGS = [
  { name: 'bottle:held', frames: held, ms: 100 },
  { name: 'bottle:spin', frames: spin, ms: 50 },
  { name: 'bottle:ground', frames: ground, ms: 100 },
  { name: 'bottle:break', frames: [0, 1, 2, 3].map(shatter), ms: 80 },
];

export function buildSheet() {
  const columns = Math.max(...TAGS.map(tag => tag.frames.length));
  const sheet = new Img(columns * CELL, TAGS.length * CELL);
  const frames = [], frameTags = [];
  TAGS.forEach((tag, row) => {
    frameTags.push({ name: tag.name, from: frames.length, to: frames.length + tag.frames.length - 1, direction: 'forward' });
    tag.frames.forEach(({ img, grip }, column) => {
      const x = column * CELL, y = row * CELL;
      sheet.blit(img, x, y);
      frames.push({
        filename: `items (${tag.name}) ${column}`,
        frame: { x, y, w: CELL, h: CELL },
        rotated: false, trimmed: false,
        spriteSourceSize: { x: 0, y: 0, w: CELL, h: CELL },
        sourceSize: { w: CELL, h: CELL },
        duration: tag.ms,
        grip,
      });
    });
  });
  const json = {
    frames,
    meta: {
      app: 'TurenkiFight scripts/art/items.mjs', version: '1.0', image: 'items.png', format: 'RGBA8888',
      size: { w: sheet.width, h: sheet.height }, scale: '1', frameTags,
    },
  };
  return { sheet, json };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = new URL('../../public/assets/items/', import.meta.url);
  mkdirSync(out, { recursive: true });
  const { sheet, json } = buildSheet();
  writeFileSync(new URL('items.png', out), encodePng(sheet));
  writeFileSync(new URL('items.json', out), JSON.stringify(json, null, 1) + '\n');
  console.log(`items.png ${sheet.width}x${sheet.height}, ${json.frames.length} frames`);
}
