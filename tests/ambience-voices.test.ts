import { describe, expect, it } from 'vitest';
import { AMBIENCE_IDS, renderAmbience } from '../src/game/presentation/audio/ambience';
import { SHOUTS_STORAGE_KEY } from '../src/game/presentation/audio/audioDirector';
import { CueBridge, type AudioCue } from '../src/game/presentation/audio/cueBridge';
import {
  AMBIENCE_BUS_LEVEL, AMBIENCE_LOUDNESS, AMBIENCE_SCENE_LEVELS, MUSIC_BUS_LEVEL, MUSIC_SCENE_LEVELS, SFX_BUS_LEVEL,
} from '../src/game/presentation/audio/mixLevels';
import { SHOUT_IDS, SHOUT_SOUNDS, type ShoutId, type ShoutKind } from '../src/game/presentation/audio/shoutBank';
import { CALL_CHIME, CUE_SOUNDS } from '../src/game/presentation/audio/soundBank';
import { renderSound, SONG_LOUDNESS } from '../src/game/presentation/audio/soundRenderer';
import { loudestRms, peakOf, SAMPLE_RATE } from '../src/game/presentation/audio/synthKit';
import { LOOK_IDS } from '../src/game/session/playerIdentity';
import { createState, step } from '../src/game/simulation/step';
import type { GameState, PlayerInput } from '../src/game/simulation/types';
import { Context, Gain, MemoryStorage, testDirector, unlockedDirector } from './fakeAudio';

const rms = (samples: Float32Array): number => loudestRms(samples, samples.length / SAMPLE_RATE);
const shout = (id: ShoutId): Float32Array => renderSound({ kind: 'shout', id });

function duel(phase: GameState['phase'] = 'fighting'): GameState {
  const state = createState(['P1', 'P2'], phase);
  Object.assign(state.fighters[0]!, { x: 300, y: 150, facing: 1, protection: 0 });
  Object.assign(state.fighters[1]!, { x: 320, y: 150, facing: -1, protection: 0 });
  return state;
}

type Heard = [string, ShoutKind];

/** A bridge that records what it hears. */
function listener(sparse = false): { bridge: CueBridge; cues: AudioCue[]; shouts: Heard[] } {
  const cues: AudioCue[] = [];
  const shouts: Heard[] = [];
  const bridge = new CueBridge(cue => cues.push(cue), false, sparse, (id, kind) => shouts.push([id, kind]));
  return { bridge, cues, shouts };
}

/** P1 starts `move` every `interval` ticks. */
function attacks(count: number, interval: number, move: 'punch' | 'spin' = 'punch'): Heard[] {
  const { bridge, shouts } = listener();
  const state = duel();
  bridge.observe(state);
  for (let index = 0; index < count; index++) {
    const tick = 1 + index * interval;
    const busy = structuredClone(state);
    busy.tick = tick;
    busy.fighters[0]!.attackMove = move;
    bridge.observe(busy);
    bridge.observe({ ...structuredClone(state), tick: tick + 1 });
  }
  return shouts;
}

describe('costume shouts', () => {
  it('gives every costume its own attack, special, hit and knockout shout', () => {
    expect([...SHOUT_IDS].sort())
      .toEqual(LOOK_IDS.flatMap(look => ['attack', 'special', 'hit', 'ko'].map(kind => `${look}-${kind}`)).sort());
    expect(new Set(SHOUT_IDS.map(id => JSON.stringify(SHOUT_SOUNDS[id].layers))).size).toBe(SHOUT_IDS.length);
  });

  it('renders short, deterministic sounds that stay under the blows', () => {
    const punch = loudestRms(renderSound({ kind: 'cue', id: 'hit' }));
    for (const id of SHOUT_IDS) {
      const samples = shout(id);
      expect(samples.every(Number.isFinite), id).toBe(true);
      expect(peakOf(samples), id).toBeGreaterThan(0.09);
      expect(peakOf(samples), id).toBeLessThanOrEqual(0.97 + 1e-6);
      expect(loudestRms(samples), id).toBeLessThan(punch);
      expect(samples.length / SAMPLE_RATE, id).toBeLessThanOrEqual(id.endsWith('-ko') ? 0.85 : 0.55);
      expect(Math.abs(samples[samples.length - 1]!), id).toBeLessThan(0.01);
    }
    expect(shout('P3-ko')).toEqual(shout('P3-ko'));
  });

  it('shouts at only every fourth attack', () => {
    expect(attacks(12, 200)).toEqual([['P1', 'attack'], ['P1', 'attack'], ['P1', 'attack']]);
  });

  it('keeps one fighter quiet for a while after a shout', () => {
    // Attacks 1, 5 and 9 would shout, but they come within a second of each other.
    expect(attacks(12, 10)).toEqual([['P1', 'attack']]);
  });

  it('shouts at every special move', () => {
    expect(attacks(3, 480, 'spin')).toEqual([['P1', 'special'], ['P1', 'special'], ['P1', 'special']]);
  });

  it('hears hits sparingly and every knockout, from the real simulation', () => {
    const { bridge, shouts } = listener();
    let state = duel();
    bridge.observe(state);
    for (let tick = 0; tick < 1800 && !state.fighters[1]!.koTimer; tick++) {
      const inputs: PlayerInput[] = tick % 40 === 0 ? [{ playerId: 'P1', moveX: 0, moveY: 0, jump: false, punch: true }] : [];
      state = step(state, inputs);
      state.fighters[1]!.x = state.fighters[0]!.x + 20;
      bridge.observe(state);
    }
    expect(state.fighters[1]!.koTimer).toBeGreaterThan(0);
    const hits = state.fighters[1]!.hitsReceived;
    const heard = shouts.filter(([id, kind]) => id === 'P2' && kind === 'hit').length;
    expect(heard).toBeGreaterThan(0);
    expect(heard).toBeLessThan(hits / 2);
    expect(shouts.filter(([id, kind]) => id === 'P2' && kind === 'ko')).toHaveLength(1);
  });

  it('is silent for wave enemies and starts over after a reset', () => {
    const { bridge, shouts } = listener();
    const before = duel();
    before.fighters[1]!.enemy = 'thug' as GameState['fighters'][number]['enemy'];
    const after = structuredClone(before);
    after.tick = 1;
    after.fighters[0]!.attackMove = 'punch';
    after.fighters[1]!.attackMove = 'punch';
    bridge.observe(before);
    bridge.observe(after);
    expect(shouts).toEqual([['P1', 'attack']]);
    bridge.reset();
    bridge.observe(before);
    bridge.observe(after);
    expect(shouts).toEqual([['P1', 'attack'], ['P1', 'attack']]);
  });

  it('plays through the effects bus and obeys mute', async () => {
    const { context, director } = await unlockedDirector();
    director.playShout('P1', 'attack');
    expect(context.effects()).toHaveLength(1);
    const level = context.effects()[0]!.connections[0] as Gain;
    expect((level.connections[0] as Gain).gain.value).toBe(SFX_BUS_LEVEL);
    director.setMuted(true);
    director.playShout('P2', 'ko');
    expect(context.effects()).toHaveLength(1);
    director.dispose();
  });

  it('has its own switch that is remembered and leaves the effects on', async () => {
    const storage = new MemoryStorage();
    const { context, director } = await unlockedDirector({ storage });
    expect(director.shouts).toBe(true);
    director.playShout('P1', 'special');
    director.setShouts(false);
    // What is being shouted stops at once.
    expect(context.effects()[0]!.stops).toHaveLength(1);
    director.playShout('P2', 'ko');
    director.playCue('hit');
    expect(context.effects()).toHaveLength(2);
    expect(storage.getItem(SHOUTS_STORAGE_KEY)).toBe('off');
    director.dispose();
    const again = await unlockedDirector({ storage });
    expect(again.director.shouts).toBe(false);
    again.director.dispose();
  });

  it('never piles up: two at once, and room for one more knockout', async () => {
    const { context, director } = await unlockedDirector();
    for (const look of LOOK_IDS) director.playShout(look, 'attack');
    expect(context.effects()).toHaveLength(2);
    for (const look of LOOK_IDS) director.playShout(look, 'ko');
    expect(context.effects()).toHaveLength(3);
    context.currentTime = 2;
    director.playShout('P1', 'hit');
    expect(context.effects()).toHaveLength(4);
    director.dispose();
  });
});

const settled = (context: Context): number[] => context.music().map(source => source.buffer!.length);

describe('arena ambience', () => {
  const rendered = new Map(AMBIENCE_IDS.map(id => [id, renderAmbience(id)]));

  it('has a loop of its own for the six arenas', () => {
    expect([...AMBIENCE_IDS].sort()).toEqual(['kkauppa', 'koulu', 'mesku', 'sokeritehdas', 'station', 'tyovaentalo']);
    const prints = AMBIENCE_IDS.map(id => rendered.get(id)!.slice(0, 4000).join());
    expect(new Set(prints).size).toBe(6);
    // Byte for byte; a deep comparison of 700 000 samples takes seconds on a loaded machine.
    const bytes = (samples: Float32Array) => Buffer.from(samples.buffer);
    expect(bytes(renderAmbience('koulu')).equals(bytes(rendered.get('koulu')!))).toBe(true);
  });

  it('loops without a jump and stays well under the music', () => {
    for (const id of AMBIENCE_IDS) {
      const samples = rendered.get(id)!;
      expect(samples.length / SAMPLE_RATE, id).toBeGreaterThanOrEqual(12);
      expect(samples.every(Number.isFinite), id).toBe(true);
      expect(peakOf(samples), id).toBeLessThan(0.3);
      expect(rms(samples), id).toBeCloseTo(AMBIENCE_LOUDNESS, 3);
      let largest = 0;
      for (let i = 1; i < samples.length; i++) largest = Math.max(largest, Math.abs(samples[i]! - samples[i - 1]!));
      expect(Math.abs(samples[0]! - samples[samples.length - 1]!), id).toBeLessThanOrEqual(largest);
    }
    // At least 9 dB under the quietest music of a match.
    const music = SONG_LOUDNESS * MUSIC_BUS_LEVEL * MUSIC_SCENE_LEVELS.fight;
    expect(AMBIENCE_LOUDNESS * AMBIENCE_BUS_LEVEL * AMBIENCE_SCENE_LEVELS.fight).toBeLessThan(music * 10 ** (-9 / 20));
  });

  const standIn = { ambienceRenderer: () => new Float32Array(128) };

  it('starts one loop when the audio is unlocked and follows the arena', async () => {
    const { context, director } = await unlockedDirector(standIn);
    expect(settled(context)).toEqual([64]);
    director.setAmbience('station');
    director.setAmbience('station');
    expect(settled(context)).toEqual([64, 128]);
    const first = context.music()[1]!;
    director.setAmbience('mesku');
    expect(first.stops).toHaveLength(1);
    expect(director.ambience).toBe('mesku');
    // The song is not touched.
    expect(context.music()[0]!.stops).toHaveLength(0);
    director.setAmbience(null);
    expect(context.music()[2]!.stops).toHaveLength(1);
    expect(director.ambience).toBeNull();
    director.dispose();
  });

  it('is remembered until the first gesture and released with the director', async () => {
    const { context, director } = await unlockedDirector({ ...standIn, gestureTarget: null });
    director.dispose();
    expect(context.music().every(source => source.stops.length > 0)).toBe(true);
    const later = testDirector(standIn);
    later.director.setAmbience('koulu');
    expect(later.context.sources).toHaveLength(0);
    await later.director.unlock();
    expect(settled(later.context)).toEqual([64, 128]);
    later.director.dispose();
    expect(later.context.music().every(source => source.stops.length === 1 && source.disconnected)).toBe(true);
  });

  it('follows the scene, under the master volume and mute', async () => {
    const { context, director } = await unlockedDirector(standIn);
    director.setAmbience('kkauppa');
    const source = context.music()[1]!;
    const bus = (source.connections[0] as Gain).connections[0] as Gain;
    expect(bus.connections[0]).toBe(context.gains[0]);
    expect(bus.gain.value).toBeCloseTo(AMBIENCE_BUS_LEVEL * AMBIENCE_SCENE_LEVELS.lobby);
    director.setMusicScene('fight');
    expect(bus.gain.value).toBeCloseTo(AMBIENCE_BUS_LEVEL * AMBIENCE_SCENE_LEVELS.fight);
    director.setMuted(true);
    expect(context.gains[0]!.gain.value).toBe(0);
    director.dispose();
  });
});

describe('announcer calls', () => {
  it('calls a match once when its countdown begins, locally and online', () => {
    for (const sparse of [false, true]) {
      const { bridge, cues } = listener(sparse);
      bridge.observe(duel('lobby'));
      bridge.observe(duel('countdown'));
      bridge.observe({ ...duel('countdown'), tick: 3 });
      expect(cues.filter(cue => cue === 'call-start')).toHaveLength(1);
      bridge.reset();
      bridge.observe(duel('countdown'));
      expect(cues.filter(cue => cue === 'call-start')).toHaveLength(2);
    }
  });

  it('opens the ten second call and the winner call with the announcer chime', () => {
    for (const cue of ['call-start', 'time-warning', 'victory'] as const) {
      expect(CUE_SOUNDS[cue].layers.slice(0, CALL_CHIME.length), cue).toEqual(CALL_CHIME);
    }
    expect(loudestRms(renderSound({ kind: 'cue', id: 'call-start' }))).toBeGreaterThan(0.05);
  });
});
