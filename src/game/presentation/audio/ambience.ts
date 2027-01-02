/**
 * A quiet background loop for each arena: a bed of filtered noise or hum and a few far-off
 * events. Sparse and low so that the music and the blows stay in front. Deterministic, seamless,
 * original work with no samples (CC0).
 */
import type { ArenaId } from '../../simulation/types';
import { AMBIENCE_LOUDNESS } from './mixLevels';
import { SAMPLE_RATE, levelGain, mixInto, renderLayer, renderLayers, seconds, type FilterSpec, type Layer } from './synthKit';

export type AmbienceId = ArenaId | 'station';
export const AMBIENCE_SECONDS = 16;
/** The end of a noise bed is faded into its start over this long. */
const SEAM_SECONDS = 1;

type Bed = {
  readonly filter: FilterSpec;
  readonly gain: number;
  readonly seed: number;
  /** Slow rise and fall: a whole number of waves per loop, so that the seam stays unheard. */
  readonly swell?: readonly [waves: number, depth: number];
};

type Ambience = {
  readonly beds: readonly Bed[];
  /** Frequencies in whole Hz, so that each ends the loop where it began. */
  readonly hum?: readonly (readonly [frequency: number, gain: number])[];
  /** Seconds into the loop, level and the sound. A tail past the end returns to the start. */
  readonly events: readonly (readonly [at: number, gain: number, layers: readonly Layer[]])[];
};

const lowpass = (frequency: number): FilterSpec => ({ type: 'lowpass', frequency });
const bandpass = (frequency: number, q: number): FilterSpec => ({ type: 'bandpass', frequency, q });

/** A soft struck note: a far chime, a cup, a shop's till. */
const ping = (frequency: number, duration: number, start = 0): Layer =>
  ({ source: 'sine', frequency, start, duration, gain: 1, attack: 0.006, release: 0.05, decay: duration * 0.3 });

const chirp = (from: number, to: number, start = 0): Layer =>
  ({ source: 'sine', frequency: from, endFrequency: to, start, duration: 0.09, gain: 1, attack: 0.02, release: 0.04 });

const knock = (frequency: number, seed: number, start = 0): Layer =>
  ({ source: 'noise', start, duration: 0.08, gain: 2, decay: 0.018, seed, filter: bandpass(frequency, 3) });

/** A far voice without words: one vowel rising or falling. */
const call = (from: number, to: number, formant: number, start = 0): Layer => ({
  source: 'saw', frequency: from, endFrequency: to, start, duration: 0.22, gain: 1.4, attack: 0.05, release: 0.1,
  filter: bandpass(formant, 4),
});

/** A passing group of rail joints. */
const rails: readonly Layer[] = [0, 0.16, 0.6, 0.76, 1.2, 1.36].map((start, i) => knock(420, 601 + i, start));
const birds: readonly Layer[] = [chirp(3400, 4300), chirp(3900, 3100, 0.13), chirp(3500, 4500, 0.27)];

export const AMBIENCE: Readonly<Record<AmbienceId, Ambience>> = {
  // Wind along the platform, the rails far off, a bird and the station chime.
  station: {
    beds: [
      { filter: lowpass(320), gain: 1, seed: 503, swell: [2, 0.45] },
      { filter: bandpass(900, 0.7), gain: 0.12, seed: 509, swell: [3, 0.6] },
    ],
    events: [
      [1.2, 0.12, birds], [5.4, 0.1, [ping(659.25, 0.9), ping(523.25, 1.2, 0.4)]],
      [9, 0.2, rails], [13.3, 0.08, birds],
    ],
  },
  // An old wooden hall: a low murmur, creaking boards and coffee cups.
  tyovaentalo: {
    beds: [
      { filter: bandpass(380, 1.2), gain: 0.7, seed: 521, swell: [5, 0.35] },
      { filter: lowpass(180), gain: 0.6, seed: 523 },
    ],
    events: [
      [2.1, 0.22, [knock(240, 611), knock(200, 613, 0.19)]], [4.6, 0.07, [ping(2350, 0.25), ping(3120, 0.18, 0.05)]],
      [7.8, 0.1, [call(150, 130, 600), call(170, 145, 560, 0.26)]], [11.2, 0.2, [knock(300, 617)]],
      [13.9, 0.06, [ping(2600, 0.22)]],
    ],
  },
  // The shop: humming coolers, the till and a trolley.
  kkauppa: {
    beds: [
      { filter: lowpass(900), gain: 0.3, seed: 541 },
      { filter: bandpass(3200, 1), gain: 0.03, seed: 547, swell: [4, 0.3] },
    ],
    hum: [[50, 0.1], [100, 0.07], [150, 0.03]],
    events: [
      [2.5, 0.07, [ping(1760, 0.14)]], [2.95, 0.07, [ping(1760, 0.14)]],
      [6.3, 0.09, [0, 0.07, 0.15, 0.21, 0.3, 0.36, 0.47].map((start, i) => knock(2100, 621 + i, start))],
      [10.8, 0.07, [ping(1760, 0.14)]], [13.4, 0.08, [ping(987.77, 0.5), ping(783.99, 0.7, 0.2)]],
    ],
  },
  // A big fair hall: air handling and a wide crowd.
  mesku: {
    beds: [
      { filter: lowpass(220), gain: 0.8, seed: 557 },
      { filter: bandpass(520, 0.8), gain: 0.55, seed: 563, swell: [3, 0.4] },
      { filter: bandpass(1400, 1.2), gain: 0.12, seed: 569, swell: [7, 0.55] },
    ],
    events: [
      [1.7, 0.06, [call(220, 280, 900), call(190, 160, 700, 0.3)]],
      [6.9, 0.1, [0, 0.21, 0.4, 0.62, 0.8].map((start, i) => knock(1500, 631 + i, start))],
      [10.1, 0.06, [call(260, 200, 820)]], [13.6, 0.05, [ping(880, 0.6), ping(1174.66, 0.8, 0.25)]],
    ],
  },
  // The sugar factory yard: machine hum, steam letting off and wagon buffers.
  sokeritehdas: {
    beds: [
      { filter: lowpass(260), gain: 0.9, seed: 587, swell: [3, 0.3] },
      { filter: bandpass(2600, 0.8), gain: 0.07, seed: 593, swell: [2, 0.8] },
    ],
    hum: [[65, 0.08], [130, 0.04]],
    events: [
      [1.4, 0.1, [knock(260, 661), knock(230, 663, 0.22)]], [5.1, 0.06, [call(210, 205, 500)]],
      [8.3, 0.18, rails], [12.2, 0.08, [ping(1480, 0.4)]],
    ],
  },
  // The school yard: a breeze, birds, children calling far off and a ball.
  koulu: {
    beds: [
      { filter: lowpass(500), gain: 0.55, seed: 571, swell: [2, 0.5] },
      { filter: bandpass(2200, 0.6), gain: 0.06, seed: 577, swell: [5, 0.6] },
    ],
    events: [
      [0.9, 0.09, birds], [3.6, 0.08, [call(380, 520, 1100), call(460, 400, 1300, 0.28)]],
      [7.2, 0.3, [knock(180, 641), knock(180, 643, 0.45), knock(190, 647, 0.78)]],
      [10.4, 0.07, birds], [12.5, 0.07, [call(500, 360, 1250)]],
    ],
  },
};

export const AMBIENCE_IDS = Object.keys(AMBIENCE) as readonly AmbienceId[];
export const isAmbienceId = (value: unknown): value is AmbienceId => AMBIENCE_IDS.includes(value as AmbienceId);

/** Noise that loops: its tail beyond the loop is cross-faded into its beginning. */
function seamless(bed: Bed): Float32Array {
  const length = seconds(AMBIENCE_SECONDS);
  const seam = seconds(SEAM_SECONDS);
  const raw = renderLayer({
    source: 'noise', duration: AMBIENCE_SECONDS + SEAM_SECONDS, gain: bed.gain, seed: bed.seed, filter: bed.filter,
    attack: 0, release: 0,
  });
  const out = raw.slice(0, length);
  for (let i = 0; i < seam; i++) {
    const turn = i / seam * Math.PI / 2;
    out[i] = raw[i]! * Math.sin(turn) + raw[length + i]! * Math.cos(turn);
  }
  if (bed.swell) {
    const [waves, depth] = bed.swell;
    for (let i = 0; i < length; i++) out[i]! *= 1 + depth * Math.sin(2 * Math.PI * waves * i / length);
  }
  return out;
}

export function renderAmbience(id: AmbienceId): Float32Array {
  const { beds, hum = [], events } = AMBIENCE[id];
  const out = new Float32Array(seconds(AMBIENCE_SECONDS));
  for (const bed of beds) mixInto(out, seamless(bed), 0);
  for (const [frequency, gain] of hum) {
    for (let i = 0; i < out.length; i++) out[i]! += gain * Math.sin(2 * Math.PI * frequency * i / SAMPLE_RATE);
  }
  for (const [at, gain, layers] of events) mixInto(out, renderLayers(layers), seconds(at), gain, true);
  const level = levelGain(out, AMBIENCE_LOUDNESS, AMBIENCE_SECONDS);
  for (let i = 0; i < out.length; i++) out[i]! *= level;
  return out;
}
