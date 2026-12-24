// Readability gate for a 640x360 arena backdrop.
//
//   node scripts/art/arena/check.mjs <backdrop.png> [more.png ...]
//
// Exits 1 if any image breaks a limit. The limits are set with headroom around
// the owner-approved station pilot; they catch mistakes, they do not judge taste.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { decodePng, rgba } from '../pixelkit.mjs';
import { FEET_BOTTOM, FEET_TOP, H, W } from './kit.mjs';

/** Rows a standing fighter's sprite can cover. */
const BODY_TOP = 110;
export const FIGHTER_COLOURS = ['#cf665c', '#54b7ae', '#e3b85e', '#9e85cc', '#c9343a'];
export const LIMITS = {
  /** Mean lightness step between neighbouring pixels where feet stand. */
  floorBusyness: 3,
  /** Percent of pixels behind fighters that are near-white or near-black. */
  extremes: 4,
  /** Percent of pixels behind fighters with a vivid colour. */
  vivid: 2,
  /** Percent of pixels behind fighters that look like a team colour. */
  teamColourClash: 3,
};

function lab([r, g, b]) {
  const lin = v => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  const [R, G, B] = [lin(r), lin(g), lin(b)];
  const f = t => t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
  const x = f((0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047);
  const y = f(0.2126 * R + 0.7152 * G + 0.0722 * B);
  const z = f((0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

export function measure(img) {
  if (img.width !== W || img.height !== H) throw new Error(`Backdrop must be ${W}x${H}`);
  const team = FIGHTER_COLOURS.map(c => lab(rgba(c)));
  let pixels = 0, extremes = 0, vivid = 0, clash = 0, steps = 0, busy = 0;
  for (let y = BODY_TOP; y <= FEET_BOTTOM; y++) {
    let previous;
    for (let x = 0; x < W; x++) {
      const [l, a, b] = lab(img.get(x, y));
      pixels++;
      if (l > 82 || l < 16) extremes++;
      if (Math.hypot(a, b) > 40) vivid++;
      if (team.some(([tl, ta, tb]) => Math.hypot(l - tl, a - ta, b - tb) < 18)) clash++;
      if (y >= FEET_TOP && previous !== undefined) { busy += Math.abs(l - previous); steps++; }
      previous = l;
    }
  }
  const percent = n => Math.round(n / pixels * 1000) / 10;
  return {
    floorBusyness: Math.round(busy / steps * 100) / 100,
    extremes: percent(extremes), vivid: percent(vivid), teamColourClash: percent(clash),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const files = process.argv.slice(2);
  if (!files.length) {
    console.error('usage: node scripts/art/arena/check.mjs <backdrop.png> [...]');
    process.exit(1);
  }
  for (const file of files) {
    const result = measure(decodePng(readFileSync(file)));
    const failed = Object.keys(LIMITS).filter(k => result[k] > LIMITS[k]);
    console.log(`${failed.length ? 'FAIL' : 'ok  '} ${file} ${JSON.stringify(result)}${failed.length ? ` over: ${failed.join(', ')}` : ''}`);
    if (failed.length) process.exitCode = 1;
  }
}
