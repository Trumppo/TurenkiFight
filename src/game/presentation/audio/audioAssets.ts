import type { AudioCue } from './cueBridge';
import type { VoiceShape } from './synthVoice';

/**
 * Replaceable audio-asset boundary. Current cue definitions are deliberately
 * generic synthesized placeholders; a later mixer can switch any entry to a
 * decoded sample buffer without changing cue callers or scene wiring.
 */
export type AudioVoiceAsset =
  | {
    readonly kind: 'synth';
    readonly shape: VoiceShape;
    /** Optional short melodic phrase, scheduled as individual procedural notes. */
    readonly notes?: readonly { readonly frequency: number; readonly offset: number }[];
  }
  | { readonly kind: 'sample'; readonly buffer: AudioBuffer; readonly playbackRate?: number; readonly peak?: number };

/** Every cue has an explicit, intentionally simple placeholder definition. */
export const PLACEHOLDER_CUE_ASSETS: Readonly<Record<AudioCue, AudioVoiceAsset>> = {
  // The combat cues differ in envelope (length, attack, decay, pitch) and noise colour,
  // so they stay distinguishable at equal loudness: tick, thud, rising chirp, rumble, crash.
  // Loudness follows weight: movement < punch < kick < heavy hit and knockout.
  hit: { kind: 'synth', shape: { frequency: 300, duration: 0.06, waveform: 'square', peak: 0.12, attack: 0.003, release: 0.02, sustain: 0.3, pitchDrop: 0.6, noise: 0.06, noiseDuration: 0.022 } },
  kick: { kind: 'synth', shape: { frequency: 165, duration: 0.095, waveform: 'triangle', peak: 0.13, attack: 0.003, release: 0.05, sustain: 0.55, pitchDrop: 0.42, noise: 0.06, noiseDuration: 0.07, noiseRate: 6000 } },
  jump: { kind: 'synth', shape: { frequency: 330, duration: 0.1, waveform: 'square', peak: 0.06, attack: 0.012, release: 0.03, pitchDrop: 1.9 } },
  land: { kind: 'synth', shape: { frequency: 100, duration: 0.085, waveform: 'triangle', peak: 0.07, attack: 0.003, release: 0.055, sustain: 0.2, pitchDrop: 0.7, noise: 0.045, noiseDuration: 0.075, noiseRate: 1100 } },
  ko: { kind: 'synth', shape: { frequency: 260, duration: 0.42, waveform: 'square', peak: 0.17, attack: 0.004, release: 0.2, sustain: 0.6, pitchDrop: 0.28, noise: 0.07, noiseDuration: 0.24, noiseRate: 3000 } },
  respawn: { kind: 'synth', shape: { frequency: 680, duration: 0.11, waveform: 'triangle', peak: 0.1 } },
  join: { kind: 'synth', shape: { frequency: 760, duration: 0.065, waveform: 'square', peak: 0.085 } },
  'match-start': { kind: 'synth', shape: { frequency: 880, duration: 0.14, waveform: 'square', peak: 0.11 } },
  'time-warning': { kind: 'synth', shape: { frequency: 990, duration: 0.075, waveform: 'square', peak: 0.095, noise: 0.02, noiseDuration: 0.035 } },
  'match-end': { kind: 'synth', shape: { frequency: 350, duration: 0.2, waveform: 'triangle', peak: 0.11, pitchDrop: 0.78 } },
  victory: {
    kind: 'synth',
    shape: { frequency: 523.25, duration: 0.12, waveform: 'square', peak: 0.12, attack: 0.004, release: 0.035 },
    notes: [
      { frequency: 523.25, offset: 0 },
      { frequency: 659.25, offset: 0.105 },
      { frequency: 783.99, offset: 0.21 },
      { frequency: 1046.5, offset: 0.315 },
    ],
  },
  confirm: { kind: 'synth', shape: { frequency: 620, duration: 0.06, waveform: 'square', peak: 0.075 } },
  'item-pickup': { kind: 'synth', shape: { frequency: 740, duration: 0.055, waveform: 'triangle', peak: 0.075, attack: 0.002, release: 0.02 } },
  'item-throw': { kind: 'synth', shape: { frequency: 430, duration: 0.085, waveform: 'square', peak: 0.09, pitchDrop: 0.68, noise: 0.025, noiseDuration: 0.035 } },
  'item-break': { kind: 'synth', shape: { frequency: 185, duration: 0.12, waveform: 'triangle', peak: 0.105, pitchDrop: 0.52, noise: 0.08, noiseDuration: 0.07 } },
  // Original procedural effects made for this project (CC0, see LICENSE-ASSETS).
  // A jumpkick, a thrown item or a throw: deeper and longer than a kick.
  'heavy-hit': { kind: 'synth', shape: { frequency: 118, duration: 0.15, waveform: 'square', peak: 0.15, attack: 0.003, release: 0.075, sustain: 0.3, pitchDrop: 0.45, noise: 0.08, noiseDuration: 0.06, noiseRate: 2400 } },
  // A hand grabbing cloth: a short upward scuffle.
  grab: { kind: 'synth', shape: { frequency: 190, duration: 0.07, waveform: 'triangle', peak: 0.06, attack: 0.012, release: 0.03, pitchDrop: 1.35, noise: 0.035, noiseDuration: 0.05, noiseRate: 2000 } },
  // A body leaving the hands: a rising whoosh, mostly noise.
  'body-throw': { kind: 'synth', shape: { frequency: 230, duration: 0.2, waveform: 'sine', peak: 0.05, attack: 0.05, release: 0.1, pitchDrop: 2.2, noise: 0.07, noiseDuration: 0.18, noiseRate: 5200 } },
  // A body hitting the floor, the heaviest thud.
  'body-land': { kind: 'synth', shape: { frequency: 76, duration: 0.19, waveform: 'triangle', peak: 0.16, attack: 0.003, release: 0.095, sustain: 0.25, pitchDrop: 0.55, noise: 0.08, noiseDuration: 0.12, noiseRate: 800 } },
  // A fighter going down: delayed, so it is heard after the blow that caused it.
  knockdown: {
    kind: 'synth',
    shape: { frequency: 94, duration: 0.13, waveform: 'sine', peak: 0.12, attack: 0.006, release: 0.07, pitchDrop: 0.7, noise: 0.05, noiseDuration: 0.09, noiseRate: 1600 },
    notes: [{ frequency: 94, offset: 0.09 }],
  },
  guard: { kind: 'synth', shape: { frequency: 420, duration: 0.05, waveform: 'triangle', peak: 0.045, attack: 0.008, release: 0.025, pitchDrop: 1.25 } },
  // A blocked strike: a dry, high knock that does not sound like damage.
  block: { kind: 'synth', shape: { frequency: 1250, duration: 0.07, waveform: 'square', peak: 0.085, attack: 0.003, release: 0.05, sustain: 0.15, pitchDrop: 0.92, noise: 0.045, noiseDuration: 0.02, noiseRate: 9000 } },
  // A wave match lost: three falling notes against the rising victory phrase.
  defeat: {
    kind: 'synth',
    shape: { frequency: 392, duration: 0.19, waveform: 'triangle', peak: 0.13, attack: 0.008, release: 0.08, pitchDrop: 0.94 },
    notes: [{ frequency: 392, offset: 0 }, { frequency: 311.13, offset: 0.17 }, { frequency: 233.08, offset: 0.34 }],
  },
  // A racket: a bright, short "pock" of strings, above every body hit.
  'racket-hit': { kind: 'synth', shape: { frequency: 880, duration: 0.075, waveform: 'triangle', peak: 0.15, attack: 0.003, release: 0.05, sustain: 0.18, pitchDrop: 0.66, noise: 0.05, noiseDuration: 0.02, noiseRate: 14000 } },
  // A rolled umbrella: a soft, muffled "fwap" of cloth.
  'umbrella-hit': { kind: 'synth', shape: { frequency: 210, duration: 0.09, waveform: 'sine', peak: 0.13, attack: 0.01, release: 0.05, sustain: 0.4, pitchDrop: 0.75, noise: 0.075, noiseDuration: 0.065, noiseRate: 3600 } },
  // A broom: a long scratchy swish that ends in a wooden knock.
  'broom-hit': {
    kind: 'synth',
    shape: { frequency: 140, duration: 0.17, waveform: 'triangle', peak: 0.14, attack: 0.03, release: 0.09, sustain: 0.45, pitchDrop: 0.8, noise: 0.085, noiseDuration: 0.15, noiseRate: 7000 },
  },
  // A wooden chair coming apart: a low crack and two rattling pieces.
  'chair-crash': {
    kind: 'synth',
    shape: { frequency: 155, duration: 0.11, waveform: 'square', peak: 0.14, attack: 0.002, release: 0.07, sustain: 0.25, pitchDrop: 0.5, noise: 0.085, noiseDuration: 0.09, noiseRate: 3000 },
    notes: [{ frequency: 155, offset: 0 }, { frequency: 220, offset: 0.08 }, { frequency: 120, offset: 0.17 }],
  },
  // A plastic crate and its bottles bouncing: high, hollow and quick.
  'crate-clatter': {
    kind: 'synth',
    shape: { frequency: 610, duration: 0.055, waveform: 'square', peak: 0.085, attack: 0.002, release: 0.035, sustain: 0.2, pitchDrop: 0.85, noise: 0.05, noiseDuration: 0.03, noiseRate: 10000 },
    notes: [{ frequency: 610, offset: 0 }, { frequency: 780, offset: 0.06 }, { frequency: 540, offset: 0.13 }, { frequency: 690, offset: 0.21 }],
  },
  // An item whose time ran out: a soft falling puff.
  'item-expire': { kind: 'synth', shape: { frequency: 520, duration: 0.2, waveform: 'triangle', peak: 0.06, attack: 0.02, release: 0.13, pitchDrop: 0.32, noise: 0.03, noiseDuration: 0.15, noiseRate: 4200 } },
  'shop-bell': {
    kind: 'synth',
    shape: { frequency: 784, duration: 0.15, waveform: 'triangle', peak: 0.07, attack: 0.004, release: 0.07 },
    notes: [{ frequency: 784, offset: 0 }, { frequency: 988, offset: 0.09 }],
  },
  'station-train': {
    kind: 'synth',
    shape: { frequency: 392, duration: 0.24, waveform: 'triangle', peak: 0.055, attack: 0.012, release: 0.12 },
    notes: [{ frequency: 392, offset: 0 }, { frequency: 523.25, offset: 0.15 }],
  },
  // Arena events (N4): original procedural effects and phrases, CC0.
  // A locomotive's two-tone horn, far off and then again.
  'train-horn': {
    kind: 'synth',
    shape: { frequency: 311.13, duration: 0.34, waveform: 'sawtooth', peak: 0.09, attack: 0.03, release: 0.1 },
    notes: [{ frequency: 311.13, offset: 0 }, { frequency: 246.94, offset: 0.36 }, { frequency: 311.13, offset: 0.85 }, { frequency: 246.94, offset: 1.21 }],
  },
  // Wheels over rail joints: low, dark noise knocking in pairs.
  'train-pass': {
    kind: 'synth',
    shape: { frequency: 62, duration: 0.2, waveform: 'square', peak: 0.075, attack: 0.008, release: 0.1, sustain: 0.4, noise: 0.085, noiseDuration: 0.18, noiseRate: 1300 },
    notes: [0, 0.14, 0.45, 0.59, 0.9, 1.04, 1.35, 1.49].map(offset => ({ frequency: 62, offset })),
  },
  // An accordion calling the line together.
  'letka-call': {
    kind: 'synth',
    shape: { frequency: 440, duration: 0.17, waveform: 'sawtooth', peak: 0.075, attack: 0.02, release: 0.05 },
    notes: [{ frequency: 440, offset: 0 }, { frequency: 554.37, offset: 0.18 }, { frequency: 659.25, offset: 0.36 }, { frequency: 554.37, offset: 0.72 }, { frequency: 739.99, offset: 0.9 }],
  },
  // Many feet hopping in step.
  'letka-stomp': {
    kind: 'synth',
    shape: { frequency: 110, duration: 0.14, waveform: 'triangle', peak: 0.1, attack: 0.004, release: 0.08, sustain: 0.2, pitchDrop: 0.6, noise: 0.06, noiseDuration: 0.08, noiseRate: 1500 },
    notes: [0, 0.27, 0.54, 0.81, 1.08, 1.35, 1.62, 1.89].map((offset, i) => ({ frequency: i % 4 === 3 ? 165 : 110, offset })),
  },
  // The school bell: a hammer rattling on a metal gong, twice.
  'school-bell': {
    kind: 'synth',
    shape: { frequency: 1046.5, duration: 0.06, waveform: 'square', peak: 0.055, attack: 0.003, release: 0.03 },
    notes: [0, 1].flatMap(ring => Array.from({ length: 10 }, (_, i) => ({ frequency: i % 2 ? 1318.5 : 1046.5, offset: ring * 0.85 + i * 0.055 }))),
  },
  // A crowd in sneakers running: quick, uneven patter.
  'rush-feet': {
    kind: 'synth',
    shape: { frequency: 150, duration: 0.08, waveform: 'triangle', peak: 0.085, attack: 0.003, release: 0.05, sustain: 0.2, pitchDrop: 0.7, noise: 0.07, noiseDuration: 0.06, noiseRate: 2600 },
    notes: [0, 0.09, 0.2, 0.27, 0.39, 0.5, 0.57, 0.7, 0.79, 0.9, 0.98, 1.11, 1.2, 1.29, 1.42, 1.5, 1.61, 1.7, 1.83, 1.9]
      .map((offset, i) => ({ frequency: [150, 185, 128][i % 3]!, offset })),
  },
  // Two-stroke engines revving behind the corner.
  'moped-buzz': {
    kind: 'synth',
    shape: { frequency: 140, duration: 0.3, waveform: 'sawtooth', peak: 0.075, attack: 0.02, release: 0.08, pitchDrop: 1.9, noise: 0.02, noiseDuration: 0.25, noiseRate: 3500 },
    notes: [{ frequency: 140, offset: 0 }, { frequency: 165, offset: 0.34 }, { frequency: 190, offset: 0.68 }],
  },
  // The convoy going by: the pitch drops as it passes.
  'moped-pass': {
    kind: 'synth',
    shape: { frequency: 330, duration: 0.38, waveform: 'sawtooth', peak: 0.07, attack: 0.05, release: 0.14, pitchDrop: 0.55, noise: 0.03, noiseDuration: 0.3, noiseRate: 4000 },
    notes: [{ frequency: 330, offset: 0 }, { frequency: 370, offset: 0.3 }, { frequency: 311, offset: 0.62 }, { frequency: 350, offset: 0.94 }, { frequency: 294, offset: 1.28 }],
  },
};
