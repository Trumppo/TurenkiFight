/**
 * Option C: layered synthesized effects. Each is a transient (the click that gives the
 * timing), a body (the low thump that gives the weight) and a texture (filtered noise).
 * Original work for this project.
 */
import { renderLayers, type Layer } from './synthKit';

export type EffectId = 'punch' | 'heavy' | 'throw' | 'ko';

export const EFFECT_LAYERS: Readonly<Record<EffectId, readonly Layer[]>> = {
  punch: [
    { source: 'noise', duration: 0.022, gain: 0.55, release: 0.012, filter: { type: 'highpass', frequency: 2200 } },
    { source: 'sine', frequency: 210, endFrequency: 62, glide: 0.07, duration: 0.16, gain: 0.9, decay: 0.045, drive: 1.2 },
    { source: 'noise', duration: 0.11, gain: 1.1, decay: 0.022, seed: 7, filter: { type: 'bandpass', frequency: 1400, endFrequency: 420, q: 1.1 } },
  ],
  heavy: [
    { source: 'noise', duration: 0.035, gain: 0.6, release: 0.02, filter: { type: 'highpass', frequency: 1600 } },
    { source: 'sine', frequency: 160, endFrequency: 38, glide: 0.16, duration: 0.42, gain: 1, decay: 0.13, drive: 2.2 },
    { source: 'triangle', frequency: 92, endFrequency: 46, duration: 0.3, gain: 0.45, decay: 0.09, drive: 1.5 },
    { source: 'noise', duration: 0.26, gain: 1.3, decay: 0.05, seed: 11, filter: { type: 'lowpass', frequency: 2600, endFrequency: 300, q: 0.9 } },
    // Crunch a moment after the contact.
    { source: 'noise', start: 0.028, duration: 0.09, gain: 0.7, decay: 0.025, seed: 23, drive: 3, filter: { type: 'bandpass', frequency: 900, q: 1.4 } },
  ],
  throw: [
    // Effort: a short grunt-like buzz as the body leaves the hands.
    { source: 'saw', frequency: 130, endFrequency: 96, duration: 0.11, gain: 0.3, attack: 0.012, release: 0.05, filter: { type: 'lowpass', frequency: 850, q: 2 } },
    // Whoosh: noise through a band that rises and falls.
    { source: 'noise', start: 0.02, duration: 0.2, gain: 1.6, attack: 0.16, release: 0.03, seed: 31, filter: { type: 'bandpass', frequency: 320, endFrequency: 2600, q: 2.2 } },
    { source: 'noise', start: 0.2, duration: 0.18, gain: 1.4, attack: 0.008, release: 0.12, seed: 37, filter: { type: 'bandpass', frequency: 2500, endFrequency: 450, q: 2.2 } },
    { source: 'sine', start: 0.02, frequency: 220, endFrequency: 620, duration: 0.24, gain: 0.16, attack: 0.1, release: 0.08 },
  ],
  ko: [
    { source: 'noise', duration: 0.04, gain: 0.7, release: 0.025, filter: { type: 'highpass', frequency: 1200 } },
    { source: 'sine', frequency: 190, endFrequency: 30, glide: 0.45, duration: 0.85, gain: 1, decay: 0.3, drive: 2.5 },
    { source: 'noise', duration: 0.75, gain: 1.2, decay: 0.17, seed: 41, filter: { type: 'lowpass', frequency: 4200, endFrequency: 180 } },
    // The fighter flies off: a falling arcade wail with an echo.
    { source: 'pulse', duty: 0.25, start: 0.05, frequency: 880, endFrequency: 110, duration: 0.6, gain: 0.3, release: 0.15, vibrato: { rate: 18, depth: 0.06, delay: 0 } },
    { source: 'pulse', duty: 0.25, start: 0.2, frequency: 880, endFrequency: 110, duration: 0.55, gain: 0.13, release: 0.2, vibrato: { rate: 18, depth: 0.06, delay: 0 } },
    // A second thud when the body comes down.
    { source: 'sine', start: 0.68, frequency: 95, endFrequency: 40, duration: 0.3, gain: 0.7, decay: 0.08, drive: 1.5 },
    { source: 'noise', start: 0.68, duration: 0.18, gain: 0.8, decay: 0.035, seed: 43, filter: { type: 'lowpass', frequency: 900 } },
  ],
};

export function renderEffect(id: EffectId): Float32Array {
  return renderLayers(EFFECT_LAYERS[id]);
}
