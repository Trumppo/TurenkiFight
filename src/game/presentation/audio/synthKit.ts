/**
 * Small offline synthesizer for the audio candidates: plain sample arrays, no Web Audio,
 * so the same code can feed a buffer in the browser and be unit-tested. Deterministic.
 */
export const SAMPLE_RATE = 44100;

export type Wave = 'sine' | 'triangle' | 'saw' | 'pulse';

export type FilterSpec = {
  readonly type: 'lowpass' | 'highpass' | 'bandpass';
  readonly frequency: number;
  /** Frequency at the end of the layer; the filter sweeps exponentially towards it. */
  readonly endFrequency?: number;
  readonly q?: number;
};

export type Layer = {
  readonly source: Wave | 'noise';
  /** Start pitch in Hz; not used by noise. */
  readonly frequency?: number;
  /** End pitch, reached after `glide` seconds. */
  readonly endFrequency?: number;
  readonly glide?: number;
  /** Pulse width, 0..1. */
  readonly duty?: number;
  readonly start?: number;
  readonly duration: number;
  readonly gain: number;
  readonly attack?: number;
  readonly release?: number;
  /** Time constant of the decay towards `sustain`. Omitted: level held until the release. */
  readonly decay?: number;
  readonly sustain?: number;
  readonly filter?: FilterSpec;
  /** Soft clipping amount; 0 is clean. */
  readonly drive?: number;
  readonly vibrato?: { readonly rate: number; readonly depth: number; readonly delay: number };
  readonly seed?: number;
};

export const seconds = (value: number): number => Math.max(0, Math.round(value * SAMPLE_RATE));

/** Removes the aliasing of a naive saw or pulse edge. */
function polyBlep(phase: number, step: number): number {
  if (phase < step) { const t = phase / step; return t + t - t * t - 1; }
  if (phase > 1 - step) { const t = (phase - 1) / step; return t * t + t + t + 1; }
  return 0;
}

function oscillate(wave: Wave, phase: number, step: number, duty: number): number {
  switch (wave) {
    case 'sine': return Math.sin(phase * 2 * Math.PI);
    case 'triangle': return 1 - 4 * Math.abs(phase - 0.5);
    case 'saw': return 2 * phase - 1 - polyBlep(phase, step);
    case 'pulse': return (phase < duty ? 1 : -1) + polyBlep(phase, step) - polyBlep((phase + 1 - duty) % 1, step);
  }
}

/** RBJ biquad; coefficients are refreshed while the cutoff sweeps. */
function filterInPlace(samples: Float32Array, spec: FilterSpec): void {
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  let b0 = 0, b1 = 0, b2 = 0, a1 = 0, a2 = 0;
  const q = spec.q ?? 0.707;
  for (let i = 0; i < samples.length; i++) {
    if (i % 32 === 0) {
      const ratio = spec.endFrequency ? (spec.endFrequency / spec.frequency) ** (i / samples.length) : 1;
      const frequency = Math.min(SAMPLE_RATE * 0.45, Math.max(20, spec.frequency * ratio));
      const omega = 2 * Math.PI * frequency / SAMPLE_RATE;
      const cos = Math.cos(omega);
      const alpha = Math.sin(omega) / (2 * q);
      const a0 = 1 + alpha;
      if (spec.type === 'lowpass') { b0 = (1 - cos) / 2; b1 = 1 - cos; b2 = b0; }
      else if (spec.type === 'highpass') { b0 = (1 + cos) / 2; b1 = -(1 + cos); b2 = b0; }
      else { b0 = alpha; b1 = 0; b2 = -alpha; }
      b0 /= a0; b1 /= a0; b2 /= a0; a1 = -2 * cos / a0; a2 = (1 - alpha) / a0;
    }
    const x = samples[i];
    const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
    samples[i] = y;
  }
}

export function renderLayer(layer: Layer): Float32Array {
  const length = Math.max(1, seconds(layer.duration));
  const out = new Float32Array(length);
  const startFrequency = layer.frequency ?? 440;
  const glide = layer.glide ?? layer.duration;
  let phase = 0;
  let seed = (layer.seed ?? 0x51f15e) >>> 0;
  for (let i = 0; i < length; i++) {
    if (layer.source === 'noise') {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      out[i] = (seed / 0xffffffff) * 2 - 1;
      continue;
    }
    const t = i / SAMPLE_RATE;
    let frequency = layer.endFrequency
      ? startFrequency * (layer.endFrequency / startFrequency) ** Math.min(1, t / glide)
      : startFrequency;
    const vibrato = layer.vibrato;
    if (vibrato && t > vibrato.delay) frequency *= 1 + vibrato.depth * Math.sin(2 * Math.PI * vibrato.rate * (t - vibrato.delay));
    const step = frequency / SAMPLE_RATE;
    out[i] = oscillate(layer.source, phase, step, layer.duty ?? 0.5);
    phase = (phase + step) % 1;
  }
  if (layer.filter) filterInPlace(out, layer.filter);

  const attack = Math.max(1, seconds(layer.attack ?? 0.002));
  const release = Math.max(1, seconds(layer.release ?? 0.01));
  const sustain = layer.sustain ?? 0;
  const drive = layer.drive ?? 0;
  const driveScale = drive > 0 ? 1 / Math.tanh(1 + drive) : 1;
  for (let i = 0; i < length; i++) {
    let level = 1;
    if (layer.decay) level = sustain + (1 - sustain) * Math.exp(-Math.max(0, i - attack) / (layer.decay * SAMPLE_RATE));
    if (i < attack) level *= i / attack;
    if (i > length - release) level *= Math.max(0, (length - 1 - i) / release);
    const sample = drive > 0 ? Math.tanh(out[i] * (1 + drive)) * driveScale : out[i];
    out[i] = sample * level * layer.gain;
  }
  return out;
}

/** Adds `samples` at `offset`. With `wrap`, a tail that runs past the end returns to the start. */
export function mixInto(target: Float32Array, samples: Float32Array, offset: number, gain = 1, wrap = false): void {
  for (let i = 0; i < samples.length; i++) {
    let at = offset + i;
    if (at >= target.length) {
      if (!wrap) return;
      at %= target.length;
    }
    target[at] += samples[i] * gain;
  }
}

export function renderLayers(layers: readonly Layer[]): Float32Array {
  const length = Math.max(...layers.map(layer => seconds(layer.start ?? 0) + Math.max(1, seconds(layer.duration))));
  const out = new Float32Array(length);
  for (const layer of layers) mixInto(out, renderLayer(layer), seconds(layer.start ?? 0));
  return out;
}

export function peakOf(samples: Float32Array): number {
  let peak = 0;
  for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
  return peak;
}

/** RMS of the loudest window; a fairer measure of how loud a short effect sounds than its peak. */
export function loudestRms(samples: Float32Array, windowSeconds = 0.05): number {
  const window = Math.max(1, Math.min(samples.length, seconds(windowSeconds)));
  let sum = 0, best = 0;
  for (let i = 0; i < samples.length; i++) {
    sum += samples[i] * samples[i];
    if (i >= window) sum -= samples[i - window] * samples[i - window];
    if (i >= window - 1) best = Math.max(best, sum / window);
  }
  return Math.sqrt(best);
}

/** Gain that brings the loudest window to `targetRms` without letting a peak pass `ceiling`. */
export function levelGain(samples: Float32Array, targetRms: number, windowSeconds = 0.05, ceiling = 0.97): number {
  const rms = loudestRms(samples, windowSeconds);
  const peak = peakOf(samples);
  return rms > 0 ? Math.min(targetRms / rms, ceiling / peak) : 1;
}

/** 16-bit mono WAV file. */
export function encodeWav(samples: Float32Array, sampleRate = SAMPLE_RATE): Uint8Array {
  const bytes = new Uint8Array(44 + samples.length * 2);
  const view = new DataView(bytes.buffer);
  const text = (at: number, value: string): void => { for (let i = 0; i < value.length; i++) bytes[at + i] = value.charCodeAt(i); };
  text(0, 'RIFF'); view.setUint32(4, 36 + samples.length * 2, true); text(8, 'WAVE');
  text(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  text(36, 'data'); view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) view.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), true);
  return bytes;
}
