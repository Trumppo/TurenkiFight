import { describe, expect, it } from 'vitest';
import { AUDIO_SETTINGS_KEY, AudioDirector } from '../src/game/presentation/audio/audioDirector';
import { playAudioBuffer } from '../src/game/presentation/audio/audioAssetPlayer';
import { CueBridge, cueForGameEvent, type AudioCue } from '../src/game/presentation/audio/cueBridge';
import { CUE_SOUNDS } from '../src/game/presentation/audio/soundBank';
import { createState } from '../src/game/simulation/step';
import type { GameEvent, GameState } from '../src/game/simulation/types';
import { Context, Gain, MemoryStorage, testDirector, unlockedDirector } from './fakeAudio';

function makeState(): GameState { return createState(['P1'], 'fighting'); }

describe('audio cue bridge', () => {
  it('defines a layered sound for every cue', () => {
    expect(Object.keys(CUE_SOUNDS).sort()).toEqual([
      'confirm', 'hit', 'jump', 'kick', 'ko', 'land', 'join', 'match-end', 'match-start', 'respawn', 'time-warning', 'victory',
      'item-break', 'item-expire', 'item-pickup', 'item-throw', 'racket-hit', 'shop-bell', 'station-train',
      'heavy-hit', 'grab', 'body-throw', 'body-land', 'knockdown', 'guard', 'block', 'defeat',
      'train-horn', 'train-pass', 'letka-call', 'letka-stomp', 'moped-buzz', 'moped-pass',
      'school-bell', 'rush-feet', 'shunt-whistle', 'train-leave', 'letka-leave', 'moped-leave', 'rush-leave',
      'umbrella-hit', 'broom-hit', 'chair-crash', 'crate-clatter',
      'special-spin', 'special-pounce', 'special-quake', 'special-staff', 'special-whistle', 'special-handbag',
      'special-slide', 'special-rush',
      'call-start',
    ].sort());
    for (const sound of Object.values(CUE_SOUNDS)) {
      expect(sound.level).toBeGreaterThan(0);
      expect(sound.layers.every(layer => layer.duration > 0 && layer.gain > 0)).toBe(true);
    }
  });

  it('maps simulation event types and attack moves to stable sound cues', () => {
    const events: GameEvent[] = [
      { tick: 4, type: 'HitLanded', move: 'punch' },
      { tick: 5, type: 'HitLanded', move: 'kick' },
      { tick: 6, type: 'HitLanded', move: 'jumpkick' },
      { tick: 7, type: 'Knockout' },
      { tick: 8, type: 'Respawned' },
      { tick: 9, type: 'MatchStarted' },
      { tick: 10, type: 'MatchEnded' },
    ];
    expect(events.map(cueForGameEvent)).toEqual(['hit', 'kick', 'heavy-hit', 'ko', 'respawn', 'match-start', 'match-end']);
  });

  it('emits the shared match-end cue for Score Brawl, Last Man Standing and Deathmatch', () => {
    for (const mode of ['score-brawl', 'last-man-standing', 'deathmatch'] as const) {
      const state = createState({ ids: ['P1', 'P2'], phase: 'results', mode });
      state.events = [{ tick: 7200, type: 'MatchEnded' }];
      const cues: AudioCue[] = [];
      new CueBridge(cue => cues.push(cue)).observe(state);
      expect(cues).toEqual(['match-end']);
    }
  });

  it('emits join, jump, land and time-warning only on observed transitions', () => {
    const cues: AudioCue[] = [];
    const bridge = new CueBridge(cue => cues.push(cue));
    bridge.observe(makeState());
    const joined = makeState();
    joined.fighters.push({ ...joined.fighters[0]!, id: 'P2', z: 0, vz: 0 });
    bridge.observe(joined);
    const airborne = { ...joined, tick: 2, remainingTicks: 600, fighters: joined.fighters.map(f => f.id === 'P1' ? { ...f, z: 3 } : f) };
    bridge.observe(airborne);
    bridge.observe(airborne); // same snapshot can be observed on every online render frame
    const landed = { ...airborne, tick: 3, fighters: airborne.fighters.map(f => f.id === 'P1' ? { ...f, z: 0 } : f) };
    bridge.observe(landed);
    expect(cues).toEqual(['join', 'jump', 'time-warning', 'land']);
  });

  it('emits pickup, throw and break cues from observed object snapshot transitions', () => {
    const cues: AudioCue[] = [];
    const bridge = new CueBridge(cue => cues.push(cue));
    const base = makeState();
    const ground = { id: 'O1', kind: 'bottle' as const, x: 320, y: 180, z: 0, state: 'ground' as const };
    bridge.observe({ ...base, objects: [ground] });
    bridge.observe({ ...base, tick: 1, objects: [{ ...ground, state: 'held', holder: 'P1', z: 18 }] });
    bridge.observe({ ...base, tick: 2, objects: [{ ...ground, state: 'airborne', holder: 'P1', z: 24, vx: 4, vz: 3 }] });
    bridge.observe({ ...base, tick: 3 });
    bridge.observe({ ...base, tick: 3 }); // repeated render frames do not repeat a cue
    expect(cues).toEqual(['item-pickup', 'item-throw', 'item-break']);
  });

  it('announces the initial roster only when enabled for online entry', () => {
    const cues: AudioCue[] = [];
    const bridge = new CueBridge(cue => cues.push(cue), true);
    bridge.observe(makeState());
    expect(cues).toEqual(['join']);
  });
});

describe('audio director', () => {
  it('plays the victory phrase as one rendered voice, and nothing while muted or suspended', async () => {
    const { context, director } = await unlockedDirector();
    director.playCue('victory');
    expect(context.effects()).toHaveLength(1);
    expect(context.effects()[0]!.buffer!.duration).toBeGreaterThan(0.7);
    expect(context.effects()[0]!.startAt).toBeCloseTo(0.004);
    context.currentTime = 2;
    director.setMuted(true);
    director.playCue('victory');
    director.setMuted(false);
    context.state = 'suspended';
    director.playCue('victory');
    expect(context.effects()).toHaveLength(1);
    expect(context.resumeCalls).toBe(1); // only the explicit unlock resumed it
    director.dispose();
  });

  it('plays a sample buffer at the requested time and tracks it', () => {
    const context = new Context();
    const tracked: AudioScheduledSourceNode[] = [];
    playAudioBuffer(context as unknown as AudioContext, context.destination as unknown as AudioNode,
      context.createBuffer(1, 4410, 44100), source => tracked.push(source), 0.25);
    expect(context.sources[0]!.startAt).toBe(0.25);
    expect(tracked).toHaveLength(1);
  });

  it('creates/resumes context only after unlock and safely persists mute and volume', async () => {
    const storage = new MemoryStorage();
    let factoryCalls = 0;
    const context = new Context();
    const { director } = testDirector({
      contextFactory: () => { factoryCalls++; return context as unknown as AudioContext; },
      storage,
    });
    expect(factoryCalls).toBe(0);
    expect(director.contextState).toBe('not-created');
    await director.unlock();
    expect(factoryCalls).toBe(1);
    expect(context.state).toBe('running');
    const [master, music, sfx] = context.gains;
    expect(master!.gain.value).toBe(0.55);
    expect(music!.gain.value).toBeCloseTo(0.9);
    expect(director.musicScene).toBe('lobby');
    expect(sfx!.gain.value).toBeCloseTo(0.8);
    director.setMuted(true);
    expect(master!.gain.value).toBe(0);
    director.setVolume(0.72);
    expect(JSON.parse(storage.getItem(AUDIO_SETTINGS_KEY)!)).toEqual({ muted: true, volume: 0.72 });
    director.setMuted(false);
    expect(master!.gain.value).toBe(0.72);
    director.dispose();
  });

  it('registers a gesture unlock callback without constructing the context early', async () => {
    const callbacks = new Map<string, () => void>();
    const target = {
      addEventListener: (name: string, callback: EventListenerOrEventListenerObject) => callbacks.set(name, callback as () => void),
      removeEventListener: (name: string) => callbacks.delete(name),
    };
    const context = new Context();
    let calls = 0;
    const { director } = testDirector({
      contextFactory: () => { calls++; return context as unknown as AudioContext; },
      gestureTarget: target,
    });
    expect(calls).toBe(0);
    callbacks.get('keydown')?.();
    await Promise.resolve();
    await Promise.resolve();
    expect(calls).toBe(1);
    expect(context.state).toBe('running');
    director.dispose();
    expect(callbacks.size).toBe(0);
  });

  it('stops and disconnects the music, all voices and the buses on cleanup', async () => {
    const { context, director } = await unlockedDirector();
    director.playCue('ko');
    expect(context.sources).toHaveLength(2);
    director.dispose();
    expect(context.sources.every(source => source.stops.length > 0 && source.disconnected)).toBe(true);
    expect([...context.gains, ...context.shapers].every(node => node.disconnected)).toBe(true);
    expect(context.closed).toBe(true);
    expect(director.contextState).toBe('unavailable');
  });

  it('releases one-shot effect nodes as matches repeat', async () => {
    const { context, director } = await unlockedDirector();
    // Master, music, effects, the limiter's drive and the song's own gain stay.
    const lasting = context.gains.length;
    for (let match = 0; match < 4; match++) {
      for (const cue of ['hit', 'kick', 'jump', 'land', 'ko', 'respawn'] as const) director.playCue(cue);
      context.finishAll();
      context.currentTime += 5;
      expect(director.activeVoiceCount).toBe(0);
      expect(context.effects().every(source => source.disconnected)).toBe(true);
      expect(context.gains.slice(lasting).every(node => node.disconnected)).toBe(true);
    }
    expect(context.effects()).toHaveLength(24);
    director.dispose();
  });

  it('uses the separately persisted settings on a subsequent director and tolerates missing audio', async () => {
    const storage = new MemoryStorage();
    storage.setItem(AUDIO_SETTINGS_KEY, JSON.stringify({ muted: true, volume: 0.32 }));
    const unavailable = new AudioDirector({ contextFactory: () => { throw new Error('no audio'); }, storage, gestureTarget: null });
    expect(unavailable.settings).toEqual({ muted: true, volume: 0.32 });
    await expect(unavailable.unlock()).resolves.toBeUndefined();
    const { context, director: restored } = await unlockedDirector({ storage });
    const master = context.gains[0] as Gain;
    expect(restored.settings).toEqual({ muted: true, volume: 0.32 });
    expect(master.gain.value).toBe(0);
    restored.dispose();
    unavailable.setMuted(false);
    expect(JSON.parse(storage.getItem(AUDIO_SETTINGS_KEY)!)).toEqual({ muted: false, volume: 0.32 });
    unavailable.dispose();
  });

  it('keeps the station event cue silent while muted', async () => {
    const { context, director } = await unlockedDirector();
    director.setMuted(true);
    director.playCue('station-train');
    expect(context.effects()).toHaveLength(0);
    director.dispose();
  });
});
