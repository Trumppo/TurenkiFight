/**
 * Every effect of the game as layers for the offline synthesizer: a transient (the click that
 * gives the timing), a body (the thump or tone that gives the weight) and a texture (filtered
 * noise). Punch, heavy hit, throw and knockout are the candidates the owner chose on
 * 2026-12-25; the rest follow the same recipe. Original work, no samples.
 */
import type { AudioCue } from './cueBridge';
import type { FilterSpec, Layer } from './synthKit';

/** `level`: target RMS of the loudest 50 ms of the rendered cue; it sets the balance between cues. */
export type CueSound = { readonly level: number; readonly layers: readonly Layer[] };

type Extra = Partial<Layer>;

const highpass = (frequency: number): FilterSpec => ({ type: 'highpass', frequency });
const lowpass = (frequency: number, endFrequency?: number): FilterSpec => ({ type: 'lowpass', frequency, endFrequency });
const bandpass = (frequency: number, q: number, endFrequency?: number): FilterSpec =>
  ({ type: 'bandpass', frequency, q, endFrequency });

/** The click of a contact. */
const click = (frequency: number, gain: number, start = 0): Layer =>
  ({ source: 'noise', start, duration: 0.022, gain, release: 0.012, filter: highpass(frequency) });

/** A falling sine: the weight of a blow or a footfall. */
const thump = (from: number, to: number, duration: number, gain: number, extra: Extra = {}): Layer =>
  ({ source: 'sine', frequency: from, endFrequency: to, glide: duration * 0.45, duration, gain,
    decay: duration * 0.3, drive: 1.2, ...extra });

/** A burst of filtered noise. */
const hiss = (duration: number, gain: number, filter: FilterSpec, extra: Extra = {}): Layer =>
  ({ source: 'noise', duration, gain, decay: duration * 0.25, filter, ...extra });

/** A chiptune note. */
const tone = (frequency: number, start: number, duration: number, gain: number, extra: Extra = {}): Layer =>
  ({ source: 'pulse', duty: 0.25, frequency, start, duration, gain, attack: 0.004, release: 0.03, ...extra });

/** A struck piece of metal or glass: the note and an inharmonic partial above it. */
const ring = (frequency: number, start: number, duration: number, gain: number): readonly Layer[] => [
  { source: 'sine', frequency, start, duration, gain, decay: duration * 0.3 },
  { source: 'sine', frequency: frequency * 2.76, start, duration: duration * 0.6, gain: gain * 0.4, decay: duration * 0.12 },
];

/** A phrase of notes, each doubled a little lower by a soft triangle. */
const phrase = (notes: readonly (readonly [number, number, number])[], gain: number): readonly Layer[] =>
  notes.flatMap(([frequency, start, duration]) => [
    tone(frequency, start, duration, gain, { decay: 0.2, sustain: 0.65 }),
    { source: 'triangle', frequency: frequency / 2, start, duration, gain: gain * 1.1, attack: 0.006, release: 0.04 },
  ]);

/** The announcer's "ding-dong", which opens every call of the match. */
export const CALL_CHIME: readonly Layer[] = [
  ...ring(1318.5, 0, 0.16, 0.5),
  ...ring(1046.5, 0.13, 0.24, 0.5),
];
/** The call that follows the chime starts this much later. */
const AFTER_CHIME = 0.3;
const called = (layers: readonly Layer[]): readonly Layer[] =>
  [...CALL_CHIME, ...layers.map(layer => ({ ...layer, start: (layer.start ?? 0) + AFTER_CHIME }))];

/** The ends of the arena passes; they are cut from those below, not written separately. */
type LeaveCue = 'train-leave' | 'letka-leave' | 'moped-leave' | 'rush-leave';

const RECIPES: Readonly<Record<Exclude<AudioCue, LeaveCue>, CueSound>> = {
  // The four the owner chose.
  hit: { level: 0.22, layers: [
    { source: 'noise', duration: 0.022, gain: 0.55, release: 0.012, filter: { type: 'highpass', frequency: 2200 } },
    { source: 'sine', frequency: 210, endFrequency: 62, glide: 0.07, duration: 0.16, gain: 0.9, decay: 0.045, drive: 1.2 },
    { source: 'noise', duration: 0.11, gain: 1.1, decay: 0.022, seed: 7, filter: { type: 'bandpass', frequency: 1400, endFrequency: 420, q: 1.1 } },
  ] },
  'heavy-hit': { level: 0.3, layers: [
    { source: 'noise', duration: 0.035, gain: 0.6, release: 0.02, filter: { type: 'highpass', frequency: 1600 } },
    { source: 'sine', frequency: 160, endFrequency: 38, glide: 0.16, duration: 0.42, gain: 1, decay: 0.13, drive: 2.2 },
    { source: 'triangle', frequency: 92, endFrequency: 46, duration: 0.3, gain: 0.45, decay: 0.09, drive: 1.5 },
    { source: 'noise', duration: 0.26, gain: 1.3, decay: 0.05, seed: 11, filter: { type: 'lowpass', frequency: 2600, endFrequency: 300, q: 0.9 } },
    // Crunch a moment after the contact.
    { source: 'noise', start: 0.028, duration: 0.09, gain: 0.7, decay: 0.025, seed: 23, drive: 3, filter: { type: 'bandpass', frequency: 900, q: 1.4 } },
  ] },
  'body-throw': { level: 0.17, layers: [
    // Effort: a short grunt-like buzz as the body leaves the hands.
    { source: 'saw', frequency: 130, endFrequency: 96, duration: 0.11, gain: 0.3, attack: 0.012, release: 0.05, filter: { type: 'lowpass', frequency: 850, q: 2 } },
    // Whoosh: noise through a band that rises and falls.
    { source: 'noise', start: 0.02, duration: 0.2, gain: 1.6, attack: 0.16, release: 0.03, seed: 31, filter: { type: 'bandpass', frequency: 320, endFrequency: 2600, q: 2.2 } },
    { source: 'noise', start: 0.2, duration: 0.18, gain: 1.4, attack: 0.008, release: 0.12, seed: 37, filter: { type: 'bandpass', frequency: 2500, endFrequency: 450, q: 2.2 } },
    { source: 'sine', start: 0.02, frequency: 220, endFrequency: 620, duration: 0.24, gain: 0.16, attack: 0.1, release: 0.08 },
  ] },
  ko: { level: 0.3, layers: [
    { source: 'noise', duration: 0.04, gain: 0.7, release: 0.025, filter: { type: 'highpass', frequency: 1200 } },
    { source: 'sine', frequency: 190, endFrequency: 30, glide: 0.45, duration: 0.85, gain: 1, decay: 0.3, drive: 2.5 },
    { source: 'noise', duration: 0.75, gain: 1.2, decay: 0.17, seed: 41, filter: { type: 'lowpass', frequency: 4200, endFrequency: 180 } },
    // The fighter flies off: a falling arcade wail with an echo.
    { source: 'pulse', duty: 0.25, start: 0.05, frequency: 880, endFrequency: 110, duration: 0.6, gain: 0.3, release: 0.15, vibrato: { rate: 18, depth: 0.06, delay: 0 } },
    { source: 'pulse', duty: 0.25, start: 0.2, frequency: 880, endFrequency: 110, duration: 0.55, gain: 0.13, release: 0.2, vibrato: { rate: 18, depth: 0.06, delay: 0 } },
    // A second thud when the body comes down.
    { source: 'sine', start: 0.68, frequency: 95, endFrequency: 40, duration: 0.3, gain: 0.7, decay: 0.08, drive: 1.5 },
    { source: 'noise', start: 0.68, duration: 0.18, gain: 0.8, decay: 0.035, seed: 43, filter: { type: 'lowpass', frequency: 900 } },
  ] },

  // Blows and falls.
  // Longer and deeper than a punch, with the leg's swish landing on a slap.
  kick: { level: 0.25, layers: [
    click(1700, 0.55),
    thump(150, 46, 0.24, 1, { drive: 1.6 }),
    hiss(0.15, 1.1, bandpass(800, 1, 240), { seed: 13 }),
    hiss(0.06, 0.5, bandpass(2600, 2), { start: 0.012, seed: 17 }),
  ] },
  'body-land': { level: 0.27, layers: [
    click(900, 0.35),
    thump(105, 32, 0.34, 1, { drive: 2 }),
    hiss(0.24, 1.2, lowpass(1300, 160), { seed: 19 }),
    thump(70, 36, 0.14, 0.45, { start: 0.14 }),
  ] },
  // Delayed, so it is heard after the blow that caused it.
  knockdown: { level: 0.2, layers: [
    thump(115, 42, 0.24, 0.9, { start: 0.09 }),
    hiss(0.14, 0.9, lowpass(1600, 250), { start: 0.09, seed: 29 }),
    hiss(0.1, 0.35, bandpass(2200, 1.2), { start: 0.15, seed: 33 }),
  ] },
  // A dry, high knock that does not sound like damage.
  block: { level: 0.18, layers: [
    click(3500, 0.6),
    { source: 'triangle', frequency: 620, endFrequency: 540, duration: 0.09, gain: 0.7, decay: 0.022 },
    { source: 'pulse', duty: 0.5, frequency: 1240, duration: 0.05, gain: 0.2, decay: 0.012 },
    hiss(0.05, 0.6, bandpass(1900, 3), { seed: 47 }),
  ] },
  guard: { level: 0.09, layers: [
    hiss(0.08, 1, bandpass(700, 1.5, 1600), { attack: 0.02, seed: 49 }),
    { source: 'triangle', frequency: 260, endFrequency: 340, duration: 0.07, gain: 0.45, attack: 0.012, release: 0.03 },
  ] },
  // A hand grabbing cloth.
  grab: { level: 0.11, layers: [
    hiss(0.05, 0.8, bandpass(1500, 1.4), { seed: 51 }),
    hiss(0.08, 0.9, bandpass(900, 1.2, 1900), { start: 0.035, seed: 53 }),
    thump(140, 90, 0.07, 0.35, { start: 0.035 }),
  ] },
  jump: { level: 0.12, layers: [
    { source: 'pulse', duty: 0.25, frequency: 280, endFrequency: 620, duration: 0.11, gain: 0.5, attack: 0.01, release: 0.04 },
    hiss(0.12, 0.6, bandpass(600, 2, 2000), { attack: 0.05, seed: 55 }),
  ] },
  land: { level: 0.1, layers: [
    thump(130, 55, 0.11, 0.9),
    hiss(0.08, 0.8, lowpass(1100, 300), { seed: 57 }),
  ] },

  // Items.
  // Strings: a bright "pock" with a ringing pitch.
  'racket-hit': { level: 0.22, layers: [
    click(4200, 0.7),
    { source: 'triangle', frequency: 940, endFrequency: 640, duration: 0.14, gain: 0.8, decay: 0.035 },
    thump(190, 90, 0.11, 0.6),
    hiss(0.07, 0.7, bandpass(2400, 2.5), { seed: 59 }),
  ] },
  // Wet cloth: soft and muffled.
  'umbrella-hit': { level: 0.2, layers: [
    hiss(0.14, 1.2, lowpass(2000, 400), { attack: 0.008, seed: 61 }),
    thump(170, 75, 0.14, 0.7),
    hiss(0.08, 0.4, bandpass(3400, 1.5), { start: 0.02, seed: 63 }),
  ] },
  // A scratchy swish that ends in a wooden knock.
  'broom-hit': { level: 0.21, layers: [
    hiss(0.15, 1.1, bandpass(3800, 1.6, 1800), { attack: 0.08, decay: undefined, release: 0.02, seed: 67 }),
    click(2000, 0.6, 0.13),
    { source: 'triangle', start: 0.13, frequency: 210, endFrequency: 120, duration: 0.13, gain: 0.9, decay: 0.035, drive: 1.5 },
  ] },
  // A wooden chair coming apart: a low crack and two rattling pieces.
  'chair-crash': { level: 0.24, layers: [
    click(1400, 0.8),
    thump(135, 44, 0.3, 0.9, { drive: 2 }),
    hiss(0.3, 1.2, bandpass(1100, 0.9, 380), { drive: 2, seed: 71 }),
    { source: 'triangle', start: 0.09, frequency: 330, endFrequency: 250, duration: 0.09, gain: 0.55, decay: 0.022 },
    { source: 'triangle', start: 0.19, frequency: 250, endFrequency: 180, duration: 0.11, gain: 0.5, decay: 0.025 },
    click(1800, 0.45, 0.19),
  ] },
  // A plastic crate and its bottles bouncing.
  'crate-clatter': { level: 0.18, layers: [
    thump(160, 80, 0.12, 0.7),
    hiss(0.12, 0.8, bandpass(1700, 2), { seed: 73 }),
    ...ring(1080, 0.02, 0.1, 0.45),
    ...ring(1420, 0.09, 0.09, 0.4),
    ...ring(940, 0.17, 0.1, 0.35),
    ...ring(1270, 0.25, 0.12, 0.25),
  ] },
  // Glass breaking.
  'item-break': { level: 0.22, layers: [
    click(3000, 0.8),
    hiss(0.22, 1, highpass(3600), { seed: 79 }),
    thump(200, 90, 0.09, 0.6),
    ...ring(2350, 0.015, 0.16, 0.3),
    ...ring(3120, 0.06, 0.14, 0.22),
  ] },
  'item-pickup': { level: 0.13, layers: [
    tone(740, 0, 0.05, 0.4),
    tone(1110, 0.045, 0.08, 0.4, { decay: 0.04 }),
    hiss(0.04, 0.4, bandpass(1600, 1.2), { seed: 83 }),
  ] },
  'item-throw': { level: 0.12, layers: [
    hiss(0.18, 1.2, bandpass(500, 2.2, 2800), { attack: 0.07, decay: undefined, release: 0.08, seed: 89 }),
    { source: 'sine', frequency: 360, endFrequency: 200, duration: 0.11, gain: 0.3, attack: 0.008, release: 0.05 },
  ] },
  'item-expire': { level: 0.08, layers: [
    { source: 'triangle', frequency: 520, endFrequency: 170, duration: 0.24, gain: 0.5, attack: 0.02, release: 0.13 },
    hiss(0.2, 0.7, lowpass(3000, 500), { attack: 0.02, seed: 97 }),
  ] },

  // Match and lobby.
  join: { level: 0.13, layers: [
    tone(523.25, 0, 0.06, 0.4),
    tone(783.99, 0.055, 0.12, 0.4, { decay: 0.06 }),
    hiss(0.02, 0.3, highpass(4000), { seed: 101 }),
  ] },
  confirm: { level: 0.12, layers: [
    tone(660, 0, 0.05, 0.4),
    tone(990, 0.048, 0.09, 0.35, { decay: 0.04 }),
    hiss(0.015, 0.4, highpass(3500), { seed: 103 }),
  ] },
  respawn: { level: 0.14, layers: [
    ...phrase([[392, 0, 0.07], [523.25, 0.06, 0.07], [659.25, 0.12, 0.07], [1046.5, 0.18, 0.16]], 0.3),
    hiss(0.3, 0.5, bandpass(800, 2, 5000), { attack: 0.18, seed: 107 }),
  ] },
  // A starting gong and a short upward call.
  'match-start': { level: 0.2, layers: [
    thump(120, 44, 0.35, 0.9, { drive: 1.6 }),
    hiss(0.5, 0.5, highpass(4200), { seed: 109 }),
    ...phrase([[523.25, 0, 0.09], [783.99, 0.09, 0.09], [1046.5, 0.18, 0.3]], 0.32),
  ] },
  // The countdown of a match begins.
  'call-start': { level: 0.16, layers: [
    ...CALL_CHIME,
    ...ring(1318.5, 0.34, 0.3, 0.4),
  ] },
  // Ten seconds left, or the boss is coming.
  'time-warning': { level: 0.17, layers: called([
    ...phrase([[987.77, 0, 0.09], [987.77, 0.14, 0.09], [1318.5, 0.28, 0.14]], 0.34),
    click(3000, 0.4),
    click(3000, 0.4, 0.14),
    click(3000, 0.4, 0.28),
  ]) },
  // The end horn.
  'match-end': { level: 0.2, layers: [
    { source: 'saw', frequency: 349.23, endFrequency: 270, duration: 0.55, gain: 0.45, attack: 0.02, release: 0.14, filter: lowpass(1900) },
    { source: 'saw', frequency: 261.63, endFrequency: 205, duration: 0.55, gain: 0.35, attack: 0.02, release: 0.14, filter: lowpass(1500) },
    thump(110, 40, 0.3, 0.7),
    hiss(0.3, 0.4, highpass(4000), { seed: 113 }),
  ] },
  victory: { level: 0.2, layers: called([
    ...phrase([[523.25, 0, 0.11], [659.25, 0.105, 0.11], [783.99, 0.21, 0.11], [1046.5, 0.315, 0.45]], 0.32),
    ...phrase([[659.25, 0.315, 0.45], [783.99, 0.315, 0.45]], 0.14),
    thump(120, 48, 0.25, 0.6, { start: 0.315 }),
    hiss(0.5, 0.35, highpass(4500), { start: 0.315, seed: 127 }),
  ]) },
  // A wave match lost: three falling notes.
  defeat: { level: 0.18, layers: [
    ...phrase([[392, 0, 0.17], [311.13, 0.17, 0.17], [233.08, 0.34, 0.5]], 0.32),
    thump(90, 34, 0.45, 0.8, { start: 0.34 }),
    hiss(0.3, 0.4, lowpass(900, 200), { start: 0.34, seed: 131 }),
  ] },

  // The special moves. Each is heard from its start, so the impact waits for the wind-up.
  // A coat whirling around twice.
  'special-spin': { level: 0.18, layers: [
    hiss(0.2, 1.4, bandpass(500, 2.2, 2600), { start: 0.1, attack: 0.08, decay: undefined, release: 0.08, seed: 227 }),
    hiss(0.18, 1.2, bandpass(2400, 2.2, 600), { start: 0.26, attack: 0.05, decay: undefined, release: 0.1, seed: 229 }),
    tone(392, 0.1, 0.09, 0.2, { endFrequency: 660 }),
  ] },
  // A springing leap.
  'special-pounce': { level: 0.18, layers: [
    { source: 'pulse', duty: 0.25, start: 0.12, frequency: 220, endFrequency: 990, duration: 0.2, gain: 0.4, attack: 0.01, release: 0.06 },
    { source: 'triangle', start: 0.34, frequency: 990, endFrequency: 330, duration: 0.24, gain: 0.4, attack: 0.02, release: 0.08 },
    hiss(0.22, 0.8, bandpass(700, 2, 2400), { start: 0.14, attack: 0.12, decay: undefined, release: 0.08, seed: 233 }),
  ] },
  // A rising strain, then the floor gives a long low rumble.
  'special-quake': { level: 0.3, layers: [
    { source: 'saw', frequency: 90, endFrequency: 180, duration: 0.25, gain: 0.25, attack: 0.05, release: 0.04, filter: lowpass(700) },
    click(1100, 0.7, 0.27),
    thump(95, 28, 0.6, 1, { start: 0.27, drive: 2.4 }),
    hiss(0.55, 1.4, lowpass(1000, 90), { start: 0.27, seed: 239 }),
    thump(70, 30, 0.2, 0.6, { start: 0.5 }),
  ] },
  // A long stick cutting the air.
  'special-staff': { level: 0.19, layers: [
    hiss(0.18, 1.6, bandpass(350, 3, 3200), { start: 0.12, attack: 0.1, decay: undefined, release: 0.05, seed: 241 }),
    hiss(0.14, 1.1, bandpass(3000, 2, 500), { start: 0.29, seed: 251 }),
    { source: 'triangle', start: 0.27, frequency: 300, endFrequency: 190, duration: 0.1, gain: 0.4, decay: 0.03 },
  ] },
  // The station master's pea whistle: two trilling blasts.
  'special-whistle': { level: 0.2, layers: [0.3, 0.52].flatMap((start, i): Layer[] => [
    { source: 'sine', frequency: 2350, start, duration: i ? 0.34 : 0.16, gain: 0.6, attack: 0.012, release: 0.05,
      vibrato: { rate: 34, depth: 0.045, delay: 0 } },
    { source: 'sine', frequency: 3130, start, duration: i ? 0.34 : 0.16, gain: 0.25, attack: 0.012, release: 0.05,
      vibrato: { rate: 34, depth: 0.045, delay: 0 } },
    { source: 'noise', start, duration: i ? 0.3 : 0.14, gain: 0.25, attack: 0.02, release: 0.06, seed: 257, filter: bandpass(2600, 3) },
  ]) },
  // The bag going round and round.
  'special-handbag': { level: 0.16, layers: [0.12, 0.29, 0.46].flatMap((start, i): Layer[] => [
    hiss(0.16, 1.3, bandpass(400, 2.4, 1900), { start, attack: 0.09, decay: undefined, release: 0.05, seed: 263 + i }),
    { source: 'triangle', start: start + 0.11, frequency: 520 - i * 40, endFrequency: 400 - i * 40, duration: 0.05, gain: 0.25, decay: 0.015 },
  ]) },
  // Soles scraping along the platform.
  'special-slide': { level: 0.17, layers: [
    hiss(0.38, 1.3, bandpass(2600, 1.2, 900), { start: 0.08, attack: 0.03, decay: undefined, release: 0.14, seed: 269 }),
    hiss(0.34, 0.6, highpass(4500), { start: 0.1, attack: 0.02, decay: undefined, release: 0.14, seed: 271 }),
    thump(120, 60, 0.1, 0.5, { start: 0.08 }),
  ] },
  // Running feet under a short two-note hoot.
  'special-rush': { level: 0.2, layers: [
    { source: 'saw', frequency: 220, start: 0, duration: 0.2, gain: 0.3, attack: 0.02, release: 0.05, filter: lowpass(1800) },
    { source: 'saw', frequency: 277.18, start: 0, duration: 0.2, gain: 0.25, attack: 0.02, release: 0.05, filter: lowpass(1800) },
    ...[0.24, 0.33, 0.42, 0.51, 0.6, 0.69].flatMap((start, i) => [
      thump(140, 60, 0.08, 0.8, { start }),
      hiss(0.05, 0.6, lowpass(1800, 400), { start, seed: 277 + i }),
    ]),
  ] },

  // The arenas and their events.
  'shop-bell': { level: 0.12, layers: [
    ...ring(783.99, 0, 0.35, 0.6),
    ...ring(987.77, 0.11, 0.45, 0.6),
    click(5000, 0.25),
  ] },
  'station-train': { level: 0.12, layers: [
    ...ring(392, 0, 0.4, 0.6),
    ...ring(523.25, 0.18, 0.55, 0.6),
    hiss(0.7, 0.25, lowpass(700), { attack: 0.2, decay: undefined, release: 0.3, seed: 137 }),
  ] },
  // A locomotive's two-tone horn, far off and then again.
  'train-horn': { level: 0.18, layers: [
    ...[[311.13, 0], [246.94, 0.36], [311.13, 0.85], [246.94, 1.21]].flatMap(([frequency, start]): Layer[] => [
      { source: 'saw', frequency: frequency!, start, duration: 0.34, gain: 0.45, attack: 0.03, release: 0.1, filter: lowpass(2200) },
      { source: 'saw', frequency: frequency! * 1.26, start, duration: 0.34, gain: 0.25, attack: 0.03, release: 0.1, filter: lowpass(1800) },
      { source: 'noise', start, duration: 0.3, gain: 0.12, attack: 0.05, release: 0.1, seed: 139, filter: bandpass(1200, 1) },
    ]),
  ] },
  // Wheels over rail joints knocking in pairs.
  'train-pass': { level: 0.16, layers: [
    hiss(1.75, 0.8, lowpass(1100, 500), { attack: 0.4, decay: undefined, release: 0.5, seed: 149 }),
    ...[0, 0.14, 0.45, 0.59, 0.9, 1.04, 1.35, 1.49].flatMap(start => [
      thump(85, 40, 0.16, 0.9, { start, drive: 2 }),
      hiss(0.07, 0.9, bandpass(1500, 1.6), { start, seed: 151 }),
    ]),
  ] },
  // An accordion calling the line together.
  'letka-call': { level: 0.18, layers: [
    ...[[440, 0], [554.37, 0.18], [659.25, 0.36], [554.37, 0.72], [739.99, 0.9]].flatMap(([frequency, start]): Layer[] => [
      { source: 'saw', frequency: frequency!, start, duration: 0.17, gain: 0.35, attack: 0.02, release: 0.05, filter: lowpass(2600) },
      // Two reeds slightly apart give the accordion its beat.
      { source: 'saw', frequency: frequency! * 1.008, start, duration: 0.17, gain: 0.3, attack: 0.02, release: 0.05, filter: lowpass(2600) },
      { source: 'pulse', duty: 0.5, frequency: frequency! / 2, start, duration: 0.17, gain: 0.12, attack: 0.02, release: 0.05 },
    ]),
  ] },
  // Many feet hopping in step.
  'letka-stomp': { level: 0.18, layers: [0, 0.27, 0.54, 0.81, 1.08, 1.35, 1.62, 1.89].flatMap((start, i) => [
    thump(i % 4 === 3 ? 160 : 115, 50, 0.17, 0.9, { start }),
    hiss(0.09, 0.8, lowpass(1800, 300), { start, seed: 157 + i }),
    hiss(0.05, 0.35, bandpass(2400, 1.5), { start: start + 0.025, seed: 171 + i }),
  ]) },
  // The school bell: a hammer rattling on a metal gong, twice.
  'school-bell': { level: 0.17, layers: [0, 0.85].flatMap(bell => [
    ...Array.from({ length: 10 }, (_, i): Layer => ({ source: 'sine', frequency: i % 2 ? 1318.5 : 1046.5,
      start: bell + i * 0.055, duration: 0.09, gain: 0.45, decay: 0.035 })),
    ...ring(1760, bell, 0.7, 0.25),
    hiss(0.55, 0.18, highpass(6000), { start: bell, decay: undefined, release: 0.1, seed: 181 }),
  ]) },
  // A shunting engine: two short, low steam whistle blasts.
  'shunt-whistle': { level: 0.17, layers: [0, 0.55].flatMap((start): Layer[] => [
    { source: 'sine', frequency: 523.25, start, duration: 0.4, gain: 0.5, attack: 0.05, release: 0.12 },
    { source: 'sine', frequency: 659.25, start, duration: 0.4, gain: 0.35, attack: 0.05, release: 0.12 },
    { source: 'noise', start, duration: 0.4, gain: 0.25, attack: 0.04, release: 0.12, seed: 191, filter: bandpass(1600, 1) },
  ]) },
  // A crowd in sneakers running: quick, uneven patter.
  'rush-feet': { level: 0.15, layers: [0, 0.09, 0.2, 0.27, 0.39, 0.5, 0.57, 0.7, 0.79, 0.9, 0.98, 1.11, 1.2, 1.29,
    1.42, 1.5, 1.61, 1.7, 1.83, 1.9].flatMap((start, i) => [
    thump([150, 185, 128][i % 3]!, 70, 0.08, 0.7, { start }),
    hiss(0.06, 0.8, bandpass([1900, 2600, 1500][i % 3]!, 1.2), { start, seed: 191 + i }),
  ]) },
  // Two-stroke engines revving behind the corner.
  'moped-buzz': { level: 0.17, layers: [[140, 0], [165, 0.34], [190, 0.68]].flatMap(([frequency, start]): Layer[] => [
    { source: 'saw', frequency: frequency!, endFrequency: frequency! * 1.9, start, duration: 0.3, gain: 0.5, attack: 0.02, release: 0.08,
      vibrato: { rate: 31, depth: 0.05, delay: 0 }, drive: 2, filter: lowpass(2400) },
    { source: 'noise', start, duration: 0.25, gain: 0.3, attack: 0.02, release: 0.08, seed: 211, filter: bandpass(900, 1.4) },
  ]) },
  // The convoy going by: the pitch drops as it passes.
  'moped-pass': { level: 0.16, layers: [
    ...[[330, 0], [370, 0.3], [311, 0.62], [350, 0.94], [294, 1.28]].map(([frequency, start]): Layer => ({
      source: 'saw', frequency: frequency!, endFrequency: frequency! * 0.55, start, duration: 0.38, gain: 0.4,
      attack: 0.05, release: 0.14, vibrato: { rate: 36, depth: 0.04, delay: 0 }, drive: 1.5, filter: lowpass(2000),
    })),
    hiss(1.66, 0.35, bandpass(1600, 0.8, 600), { attack: 0.5, decay: undefined, release: 0.5, seed: 223 }),
  ] },
};

/** The layers of a pass from `from` seconds on, moved to the start and played a little quieter. */
const tailOf = (pass: CueSound, from: number, level: number): CueSound => ({
  level,
  layers: pass.layers.filter(layer => (layer.start ?? 0) >= from).map(layer => ({ ...layer, start: layer.start! - from })),
});

const mopedTail = tailOf(RECIPES['moped-pass'], 1.28, 0.12);
/** The road noise under the convoy, cut to the length of the last engine. */
const roadNoise: Layer = { ...RECIPES['moped-pass'].layers.find(layer => layer.source === 'noise')!,
  duration: 0.38, attack: 0.02, release: 0.2 };

export const CUE_SOUNDS: Readonly<Record<AudioCue, CueSound>> = {
  ...RECIPES,
  // Heard once as the art of an arena event drives out; each is over within half a second.
  'train-leave': tailOf(RECIPES['train-pass'], 1.35, 0.12),
  'letka-leave': tailOf(RECIPES['letka-stomp'], 1.62, 0.13),
  'moped-leave': { level: mopedTail.level, layers: [...mopedTail.layers, roadNoise] },
  'rush-leave': tailOf(RECIPES['rush-feet'], 1.61, 0.11),
};
