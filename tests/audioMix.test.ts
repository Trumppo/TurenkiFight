import { describe, expect, it } from 'vitest';
import { AudioDirector } from '../src/game/presentation/audio/audioDirector';
import { PLACEHOLDER_CUE_ASSETS } from '../src/game/presentation/audio/audioAssets';
import { CueBridge, type AudioCue } from '../src/game/presentation/audio/cueBridge';
import {
  DEFAULT_MASTER_VOLUME, MUSIC_BUS_LEVEL, MUSIC_SCENE_LEVELS, SFX_BUS_LEVEL,
} from '../src/game/presentation/audio/mixLevels';
import { musicStepSeconds } from '../src/game/presentation/audio/musicArrangement';
import { createSynthVoice, type VoiceContext, type VoiceShape } from '../src/game/presentation/audio/synthVoice';
import { createState } from '../src/game/simulation/step';

type Automation = { kind: 'set' | 'linear' | 'exponential' | 'target'; value: number; time: number; constant?: number };

class Param {
  events: Automation[] = [];
  cancels = 0;
  get value(): number { return this.events.at(-1)?.value ?? 1; }
  setValueAtTime(value: number, time: number): void { this.events.push({ kind: 'set', value, time }); }
  linearRampToValueAtTime(value: number, time: number): void { this.events.push({ kind: 'linear', value, time }); }
  exponentialRampToValueAtTime(value: number, time: number): void { this.events.push({ kind: 'exponential', value, time }); }
  setTargetAtTime(value: number, time: number, constant: number): void { this.events.push({ kind: 'target', value, time, constant }); }
  cancelScheduledValues(time: number): void { this.cancels++; this.events = this.events.filter(event => event.time < time); }
}

class Node {
  disconnected = false;
  connect(): void {}
  disconnect(): void { this.disconnected = true; }
}
class Gain extends Node { gain = new Param(); }
class Source extends Node {
  onended: ((event: Event) => void) | null = null;
  startAt = 0;
  stops: number[] = [];
  start(when = 0): void { this.startAt = when; }
  stop(when = 0): void { this.stops.push(when); }
}
class Oscillator extends Source { frequency = new Param(); type: OscillatorType = 'sine'; }
class Noise extends Source { buffer: { samples: Float32Array } | null = null; playbackRate = new Param(); }

class Context {
  currentTime = 0;
  sampleRate = 48_000;
  state: AudioContextState = 'suspended';
  destination = new Node();
  gains: Gain[] = [];
  oscillators: Oscillator[] = [];
  noises: Noise[] = [];
  async resume(): Promise<void> { this.state = 'running'; }
  async close(): Promise<void> { this.state = 'closed'; }
  createGain(): GainNode { const node = new Gain(); this.gains.push(node); return node as unknown as GainNode; }
  createOscillator(): OscillatorNode { const node = new Oscillator(); this.oscillators.push(node); return node as unknown as OscillatorNode; }
  createBufferSource(): AudioBufferSourceNode { const node = new Noise(); this.noises.push(node); return node as unknown as AudioBufferSourceNode; }
  createBuffer(_channels: number, length: number): AudioBuffer {
    const samples = new Float32Array(length);
    return { samples, getChannelData: () => samples } as unknown as AudioBuffer;
  }
  finishAll(): void { for (const source of [...this.oscillators, ...this.noises]) source.onended?.(new Event('ended')); }
}

const COMBAT: readonly AudioCue[] = ['hit', 'kick', 'jump', 'land', 'ko', 'racket-hit', 'item-break',
  'heavy-hit', 'body-land', 'block', 'umbrella-hit', 'broom-hit', 'chair-crash', 'crate-clatter'];

function shapeOf(cue: AudioCue): VoiceShape {
  const asset = PLACEHOLDER_CUE_ASSETS[cue];
  if (asset.kind !== 'synth') throw new Error(`${cue} is not synthesized`);
  return asset.shape;
}

function render(cue: AudioCue): { envelope: number[]; pitch: number[]; noise: Float32Array | null } {
  const context = new Context();
  createSynthVoice(context as unknown as VoiceContext, context.destination as unknown as AudioNode, shapeOf(cue), () => {}, 0);
  const events = context.gains[0]!.gain.events;
  const peak = Math.max(...events.map(event => event.value));
  const start = context.oscillators[0]!.frequency.events[0]!.value;
  return {
    // Normalised to the peak, so a pure volume change cannot satisfy the comparison.
    envelope: events.flatMap(event => [event.time, event.value / peak]),
    pitch: context.oscillators[0]!.frequency.events.map(event => event.value / start),
    noise: context.noises[0]?.buffer?.samples ?? null,
  };
}

async function unlocked(): Promise<{ context: Context; director: AudioDirector; tick: () => void; timers: number[] }> {
  const context = new Context();
  const timers: number[] = [];
  let callback = (): void => {};
  const director = new AudioDirector({
    contextFactory: () => context as unknown as AudioContext,
    storage: null,
    gestureTarget: null,
    setIntervalFn: next => { callback = next; timers.push(1); return 1 as unknown as ReturnType<typeof setInterval>; },
    clearIntervalFn: () => undefined,
  });
  await director.unlock();
  return { context, director, tick: () => callback(), timers };
}

describe('combat cue design', () => {
  it('differs pairwise in envelope and in noise content, not only in volume', () => {
    const voices = COMBAT.map(render);
    for (let a = 0; a < COMBAT.length; a++) {
      for (let b = a + 1; b < COMBAT.length; b++) {
        const pair = `${COMBAT[a]} vs ${COMBAT[b]}`;
        expect(voices[a]!.envelope, pair).not.toEqual(voices[b]!.envelope);
        expect(voices[a]!.pitch, pair).not.toEqual(voices[b]!.pitch);
        const left = voices[a]!.noise;
        const right = voices[b]!.noise;
        expect(left === null && right === null, pair).toBe(false);
        if (left && right) expect(Array.from(left), pair).not.toEqual(Array.from(right));
      }
    }
  });

  it('darkens noise by holding values and keeps it reproducible', () => {
    const changes = (samples: Float32Array): number =>
      samples.reduce((count, value, index) => count + (index > 0 && value !== samples[index - 1] ? 1 : 0), 0) / samples.length;
    expect(changes(render('hit').noise!)).toBeGreaterThan(changes(render('kick').noise!));
    expect(changes(render('kick').noise!)).toBeGreaterThan(changes(render('ko').noise!));
    expect(changes(render('ko').noise!)).toBeGreaterThan(changes(render('land').noise!));
    expect(render('jump').noise).toBeNull();
    expect(Array.from(render('land').noise!)).toEqual(Array.from(render('land').noise!));
  });

  it('keeps every effect clearly below full scale even at maximum volume', () => {
    expect(DEFAULT_MASTER_VOLUME).toBeLessThanOrEqual(0.6);
    for (const asset of Object.values(PLACEHOLDER_CUE_ASSETS)) {
      if (asset.kind !== 'synth') continue;
      const peak = (asset.shape.peak ?? 0.15) + (asset.shape.noise ?? 0);
      // Eight fighters triggering the same voice in one tick, volume slider at 1.
      expect(8 * peak * SFX_BUS_LEVEL).toBeLessThan(0.6);
    }
  });
});

describe('music scenes', () => {
  it('selects lobby, fight and results levels with a fade on each real change only', async () => {
    const { context, director, timers } = await unlocked();
    const [master, music, sfx] = context.gains;
    const planned = context.oscillators.length;
    expect(music!.gain.value).toBeCloseTo(MUSIC_BUS_LEVEL * MUSIC_SCENE_LEVELS.lobby);
    expect(MUSIC_SCENE_LEVELS.lobby).toBeGreaterThan(MUSIC_SCENE_LEVELS.fight);
    expect(MUSIC_SCENE_LEVELS.fight).toBeGreaterThan(MUSIC_SCENE_LEVELS.results);

    for (const scene of ['fight', 'results', 'lobby', 'fight'] as const) {
      context.currentTime += 1;
      director.setMusicScene(scene);
      const last = music!.gain.events.at(-1)!;
      expect(last.kind).toBe('target');
      expect(last.value).toBeCloseTo(MUSIC_BUS_LEVEL * MUSIC_SCENE_LEVELS[scene]);
      expect(last.constant).toBeGreaterThanOrEqual(0.2);
    }

    const before = [master, music, sfx].map(bus => bus!.gain.events.length);
    for (let frame = 0; frame < 600; frame++) director.setMusicScene('fight');
    expect([master, music, sfx].map(bus => bus!.gain.events.length)).toEqual(before);
    // The loop was never stopped or restarted by a scene change.
    expect(timers).toHaveLength(1);
    expect(context.oscillators).toHaveLength(planned);
    expect(context.oscillators.every(source => source.stops.length === 1)).toBe(true);
    director.dispose();
  });

  it('keeps the two-state ducking call of the online scene working', async () => {
    const { director } = await unlocked();
    director.setMusicDucked(true);
    expect(director.musicScene).toBe('results');
    director.setMusicDucked(false);
    expect(director.musicScene).toBe('fight');
    director.dispose();
  });

  it('keeps the chosen scene level through mute and volume changes', async () => {
    const { context, director } = await unlocked();
    director.setMusicScene('results');
    director.setMuted(true);
    director.setMuted(false);
    director.setVolume(1);
    expect(context.gains[1]!.gain.value).toBeCloseTo(MUSIC_BUS_LEVEL * MUSIC_SCENE_LEVELS.results);
    director.dispose();
  });

  it('skips missed steps after a stalled timer instead of playing them as a burst', async () => {
    const { context, director, tick } = await unlocked();
    const before = context.oscillators.length;
    context.currentTime = 60;
    tick();
    const late = context.oscillators.slice(before);
    expect(late.length).toBeLessThanOrEqual(1);
    context.currentTime = 60 + musicStepSeconds;
    tick();
    const resumed = context.oscillators.slice(before);
    expect(resumed.length).toBeGreaterThan(0);
    for (const source of resumed) {
      expect(source.startAt).toBeGreaterThanOrEqual(60);
      // Still on the original beat grid.
      expect(source.startAt / musicStepSeconds).toBeCloseTo(Math.round(source.startAt / musicStepSeconds), 6);
    }
    director.dispose();
  });
});

describe('repeated matches', () => {
  it('cancels a queued victory phrase when the results are left', async () => {
    const { context, director } = await unlocked();
    director.setMusicScene('results');
    const before = context.oscillators.length;
    director.playCue('victory');
    director.playCue('confirm');
    const [first, second, third, fourth, confirm] = context.oscillators.slice(before);
    director.setMusicScene('lobby');
    for (const note of [first, second, third, fourth]) expect(note!.stops).toHaveLength(2);
    expect(confirm!.stops).toHaveLength(1);
    director.dispose();
  });

  it('does not accumulate gain nodes, voices or bus automation over many matches', async () => {
    const { context, director } = await unlocked();
    const bridge = new CueBridge(cue => director.playCue(cue));
    const busEvents: number[] = [];
    for (let match = 0; match < 5; match++) {
      for (const phase of ['lobby', 'countdown', 'fighting', 'results'] as const) {
        context.currentTime += 1;
        const state = createState(['P1', 'P2'], phase);
        state.events = phase === 'results' ? [{ tick: 100, type: 'MatchEnded' }] : [];
        bridge.observe(state);
        director.setMusicScene(phase === 'results' ? 'results' : phase === 'lobby' ? 'lobby' : 'fight');
      }
      director.playCue('victory');
      bridge.reset();
      director.setMusicScene('lobby');
      context.finishAll();
      expect(director.activeVoiceCount).toBe(0);
      expect(context.gains.slice(3).every(node => node.disconnected)).toBe(true);
      busEvents.push(context.gains[1]!.gain.events.length);
    }
    // Each match adds the same fade events and nothing per frame or per voice.
    const growth = busEvents.slice(1).map((count, index) => count - busEvents[index]!);
    expect(new Set(growth).size).toBe(1);
    expect(growth[0]).toBeLessThanOrEqual(3);
    director.dispose();
  });
});
