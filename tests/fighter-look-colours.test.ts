import { describe, expect, it } from 'vitest';
import { contrastRatio, FIGHTER_MARKER_FLOORS } from '../src/game/presentation/fighterMarker';
// @ts-expect-error The art tools are plain JavaScript without declarations.
import { LOOKS } from '../scripts/art/fighters.mjs';

/**
 * The main coat of each costume must stay apart from the others for players with colour-vision deficiency, and
 * from the arena floors the fighters stand on. Vision is simulated with the Machado, Oliveira and Fernandes (2009)
 * severity-1.0 matrices, applied to linear RGB; distance is CIE76 delta E in CIELAB (D65).
 */
type Rgb = [number, number, number];
type Matrix = readonly [readonly [number, number, number], readonly [number, number, number], readonly [number, number, number]];

const VISIONS: Readonly<Record<string, Matrix>> = {
  normal: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  protan: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deutan: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.011820, 0.042940, 0.968881]],
  tritan: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.303900]],
};
/** The handoff figure for the smallest acceptable distance between two costume coats. */
const MIN_DELTA_E = 17;
/** Costumes whose coats were not changed by TURENKI-FIGHTER-SKETCHES: the floor contrast bar is set by them. */
const UNCHANGED = ['P1', 'P3', 'P4', 'P5', 'P6'];

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toSrgb = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
const clamp01 = (c: number) => Math.min(1, Math.max(0, c));
const hexRgb = (hex: string): Rgb => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255) as unknown as Rgb;

function simulate(hex: string, matrix: Matrix): Rgb {
  const [r, g, b] = hexRgb(hex).map(toLinear);
  return matrix.map(([a, c, d]) => clamp01(toSrgb(clamp01(a * r + c * g + d * b)))) as unknown as Rgb;
}

function toLab([r, g, b]: Rgb): [number, number, number] {
  const [lr, lg, lb] = [r, g, b].map(toLinear);
  const x = (0.4124 * lr + 0.3576 * lg + 0.1805 * lb) / 0.95047;
  const y = 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
  const z = (0.0193 * lr + 0.1192 * lg + 0.9505 * lb) / 1.08883;
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
}

function deltaE(a: Rgb, b: Rgb): number {
  const [la, aa, ba] = toLab(a), [lb, ab, bb] = toLab(b);
  return Math.hypot(la - lb, aa - ab, ba - bb);
}

const coats = Object.entries(LOOKS as Record<string, { colours: { coat: string } }>)
  .map(([id, look]) => ({ id, hex: look.colours.coat }));

describe('costume coat colours', () => {
  it('covers all eight costumes', () => {
    expect(coats.map(coat => coat.id)).toEqual(['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8']);
  });

  it.each(Object.keys(VISIONS))('keeps every pair at least %s delta E %i apart', vision => {
    const matrix = VISIONS[vision]!;
    for (const [index, first] of coats.entries()) for (const second of coats.slice(index + 1)) {
      const distance = deltaE(simulate(first.hex, matrix), simulate(second.hex, matrix));
      expect(distance, `${first.id} and ${second.id} under ${vision}`).toBeGreaterThanOrEqual(MIN_DELTA_E);
    }
  });

  it('keeps every coat at least as far from each arena floor as the least distinct unchanged coat', () => {
    const contrastOn = (hex: string, floor: number) => contrastRatio(parseInt(hex.slice(1), 16), floor);
    const bar = Math.min(...coats.filter(coat => UNCHANGED.includes(coat.id))
      .flatMap(({ hex }) => Object.values(FIGHTER_MARKER_FLOORS).map(floor => contrastOn(hex, floor))));
    for (const { id, hex } of coats) for (const [arena, floor] of Object.entries(FIGHTER_MARKER_FLOORS)) {
      expect(contrastOn(hex, floor), `${id} on ${arena}, bar ${bar.toFixed(3)}`).toBeGreaterThanOrEqual(bar);
    }
  });
});
