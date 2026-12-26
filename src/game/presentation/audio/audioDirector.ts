import { isAmbienceId, type AmbienceId } from './ambience';
import { playAudioBuffer } from './audioAssetPlayer';
import type { AudioCue } from './cueBridge';
import { limiterCurve } from './outputLimiter';
import { SHOUT_IDS, SHOUT_SOUNDS, type ShoutId, type ShoutKind } from './shoutBank';
import { CUE_SOUNDS } from './soundBank';
import { ambienceSamples, cueSamples, prepareSounds, shoutSamples, songSamples } from './soundStore';
import { BOSS_SONG_ID, ROTATION_SONG_IDS, SONG_IDS, type SongId } from './songs';
import { SAMPLE_RATE } from './synthKit';
import { VoiceLimiter } from './voiceLimiter';
import type { LookId } from '../../session/playerIdentity';
import {
  AMBIENCE_BUS_LEVEL, AMBIENCE_FADE_SECONDS, AMBIENCE_SCENE_LEVELS, SHOUT_VOICES, DEFAULT_MASTER_VOLUME, LIMITER_RANGE, MUSIC_BUS_LEVEL, MUSIC_FADE_SECONDS, MUSIC_SCENE_LEVELS, SFX_BUS_LEVEL,
  SONG_CHANGE_SECONDS, type MusicScene,
} from './mixLevels';

export const AUDIO_SETTINGS_KEY = 'turenkifight.audio.v1';
/** The song of the last match, so that the next page load does not start with a repeat. */
export const MUSIC_SONG_KEY = 'turenkifight.music.v1';
/** The match songs already played in this round of the rotation. */
export const MUSIC_PLAYED_KEY = 'turenkifight.music.played.v1';
/** `off` when the player has switched the shouts off; the effects stay. */
export const SHOUTS_STORAGE_KEY = 'turenkifight.shouts.v1';
/** A hidden page fades out for this long before the audio clock is suspended. */
export const PAGE_FADE_MS = 100;
export type AudioSettings = { muted: boolean; volume: number };
type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;
type AudioContextLike = AudioContext;

/** The phrases of the results; they follow the end horn and stop with the results. */
const RESULT_CUES: ReadonlySet<AudioCue> = new Set(['victory', 'defeat']);

type AudioDirectorOptions = {
  contextFactory?: () => AudioContextLike;
  storage?: StorageLike | null;
  gestureTarget?: Pick<Window, 'addEventListener' | 'removeEventListener'> | null;
  visibilityTarget?: Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'> | null;
  /** Tests replace the song renderer; the game renders in a worker. */
  songRenderer?: (id: SongId) => Float32Array | Promise<Float32Array>;
  ambienceRenderer?: (id: AmbienceId) => Float32Array | Promise<Float32Array>;
  random?: () => number;
};

const DEFAULT_SETTINGS: AudioSettings = { muted: false, volume: DEFAULT_MASTER_VOLUME };

function browserStorage(): StorageLike | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
}

/** One of the offered songs that is not taken, or any of them when all are. */
function pickSong(random: () => number, offered: readonly SongId[], ...taken: readonly (SongId | null)[]): SongId {
  const free = offered.filter(id => !taken.includes(id));
  const from = free.length ? free : offered;
  return from[Math.min(from.length - 1, Math.floor(random() * from.length))]!;
}

function readPlayed(storage: StorageLike | null): SongId[] {
  try {
    const stored: unknown = JSON.parse(storage?.getItem(MUSIC_PLAYED_KEY) ?? 'null');
    return Array.isArray(stored) ? ROTATION_SONG_IDS.filter(id => stored.includes(id)) : [];
  } catch { return []; }
}

function readSong(storage: StorageLike | null): SongId | null {
  try {
    const stored = storage?.getItem(MUSIC_SONG_KEY);
    return SONG_IDS.find(id => id === stored) ?? null;
  } catch { return null; }
}

function readSettings(storage: StorageLike | null): AudioSettings {
  if (!storage) return { ...DEFAULT_SETTINGS };
  try {
    const parsed = JSON.parse(storage.getItem(AUDIO_SETTINGS_KEY) ?? 'null') as Partial<AudioSettings> | null;
    return {
      muted: typeof parsed?.muted === 'boolean' ? parsed.muted : DEFAULT_SETTINGS.muted,
      volume: typeof parsed?.volume === 'number' && Number.isFinite(parsed.volume)
        ? Math.max(0, Math.min(1, parsed.volume)) : DEFAULT_SETTINGS.volume,
    };
  } catch { return { ...DEFAULT_SETTINGS }; }
}

/** Presentation-only Web Audio owner. Context creation is deferred until a user gesture. */
export class AudioDirector {
  private readonly storage: StorageLike | null;
  private readonly contextFactory: () => AudioContextLike;
  private readonly target: AudioDirectorOptions['gestureTarget'];
  private readonly songRenderer: (id: SongId) => Float32Array | Promise<Float32Array>;
  private readonly random: () => number;
  private readonly ambienceRenderer: (id: AmbienceId) => Float32Array | Promise<Float32Array>;
  private ambienceBus: GainNode | null = null;
  private ambienceId: AmbienceId | null = null;
  private ambiencePlaying: { id: AmbienceId; source: AudioBufferSourceNode; level: GainNode } | null = null;
  private ambienceRequested: AmbienceId | null = null;
  private shoutsEnabled: boolean;
  private readonly shoutBuffers = new Map<ShoutId, AudioBuffer>();
  private shouting: { source: AudioScheduledSourceNode; end: number }[] = [];
  private currentSettings: AudioSettings;
  private context: AudioContextLike | null = null;
  private masterBus: GainNode | null = null;
  private musicBus: GainNode | null = null;
  private sfxBus: GainNode | null = null;
  private driveBus: GainNode | null = null;
  private limiterNode: WaveShaperNode | null = null;
  private readonly cueBuffers = new Map<AudioCue, AudioBuffer>();
  private readonly songBuffers = new Map<SongId, AudioBuffer>();
  /** Every loop not yet ended: the playing song and one that is fading out. */
  private readonly loops = new Map<AudioBufferSourceNode, GainNode>();
  private playing: { id: SongId; source: AudioBufferSourceNode; level: GainNode } | null = null;
  private requestedSong: SongId | null = null;
  /** The song of the lobby and of the matches; the boss song plays over it. */
  private song: SongId;
  private matchSong: SongId | null;
  private played: SongId[];
  private boss = false;
  private readonly sources = new Set<AudioScheduledSourceNode>();
  private readonly voiceNodes = new Set<AudioNode>();
  /** Voices of the results phrase, which may still be queued when a new match begins. */
  private readonly flourishSources = new Set<AudioScheduledSourceNode>();
  private readonly limiter = new VoiceLimiter();
  private scene: MusicScene = 'lobby';
  private disposed = false;
  private unlocking = false;
  private audioFailureReported = false;
  private readonly onGesture = (): void => { void this.unlock(); };
  private readonly page: AudioDirectorOptions['visibilityTarget'];
  private readonly onVisibility = (): void => {
    if (this.hidden) this.silenceHidden();
    else void this.resumeVisible();
  };

  constructor(options: AudioDirectorOptions = {}) {
    this.storage = options.storage === undefined ? browserStorage() : options.storage;
    this.contextFactory = options.contextFactory ?? (() => {
      const Context = globalThis.AudioContext;
      if (!Context) throw new Error('Web Audio is unavailable');
      return new Context();
    });
    this.target = options.gestureTarget === undefined
      ? (typeof window === 'undefined' ? null : window) : options.gestureTarget;
    this.page = options.visibilityTarget === undefined
      ? (typeof document === 'undefined' ? null : document) : options.visibilityTarget;
    this.page?.addEventListener('visibilitychange', this.onVisibility);
    this.songRenderer = options.songRenderer ?? songSamples;
    this.ambienceRenderer = options.ambienceRenderer ?? ambienceSamples;
    this.random = options.random ?? Math.random;
    try { this.shoutsEnabled = this.storage?.getItem(SHOUTS_STORAGE_KEY) !== 'off'; }
    catch { this.shoutsEnabled = true; }
    this.currentSettings = readSettings(this.storage);
    this.matchSong = readSong(this.storage);
    this.played = readPlayed(this.storage);
    // The lobby may play any rotation song, but not the only one the round still owes a match.
    const owed = this.unplayed();
    this.song = pickSong(this.random, ROTATION_SONG_IDS, owed.length === 1 ? owed[0]! : null);
    this.target?.addEventListener('keydown', this.onGesture);
    this.target?.addEventListener('pointerdown', this.onGesture);
    this.target?.addEventListener('touchstart', this.onGesture);
  }

  get settings(): AudioSettings { return { ...this.currentSettings }; }
  get activeVoiceCount(): number { return this.sources.size; }
  get contextState(): AudioContextState | 'unavailable' | 'not-created' {
    if (!this.context) return this.disposed ? 'unavailable' : 'not-created';
    return this.context.state;
  }

  async unlock(): Promise<void> {
    // A hidden page stays silent; the next gesture on the visible page starts the audio.
    if (this.disposed || this.unlocking || this.hidden) return;
    this.unlocking = true;
    try {
      if (!this.context) {
        this.context = this.contextFactory();
        this.masterBus = this.context.createGain();
        this.musicBus = this.context.createGain();
        this.sfxBus = this.context.createGain();
        this.musicBus.connect(this.masterBus);
        this.sfxBus.connect(this.masterBus);
        this.driveBus = this.context.createGain();
        this.limiterNode = this.context.createWaveShaper();
        this.limiterNode.curve = limiterCurve();
        this.driveBus.gain.value = 1 / LIMITER_RANGE;
        this.masterBus.connect(this.driveBus);
        this.driveBus.connect(this.limiterNode);
        this.limiterNode.connect(this.context.destination);
        this.applyGains(true);
      }
      if (this.context.state !== 'running') await this.context.resume();
      if (this.disposed) return;
      if (this.hidden) this.silenceHidden();
      else if (this.context.state === 'running') this.startAudio();
      else this.reportAudioFailure('Browser playback may require another user gesture.');
    } catch (error) {
      // Audio is optional; autoplay restrictions and missing implementations never block play.
      this.reportAudioFailure('Audio could not start; gameplay will continue silently.', error);
    } finally {
      this.unlocking = false;
    }
  }

  setMuted(muted: boolean): void {
    this.currentSettings = { ...this.currentSettings, muted };
    this.persist();
    this.applyGains();
  }

  setVolume(volume: number): void {
    this.currentSettings = { ...this.currentSettings, volume: Math.max(0, Math.min(1, Number.isFinite(volume) ? volume : 0)) };
    this.persist();
    this.applyGains();
  }

  playCue(cue: AudioCue): void {
    // Effects of a hidden page are dropped, not queued for its return.
    if (!this.context || !this.sfxBus || this.disposed || this.hidden || this.currentSettings.muted ||
        this.context.state !== 'running') return;
    const now = this.context.currentTime;
    const flourish = RESULT_CUES.has(cue);
    const start = flourish ? this.limiter.endOf('match-end', now) : now;
    if (!this.limiter.admit(cue, now, start)) return;
    try {
      playAudioBuffer(this.context, this.sfxBus, this.buffer(this.cueBuffers, cue, cueSamples),
        (source, nodes) => {
          if (flourish) this.flourishSources.add(source);
          this.track(source, nodes);
        }, start + 0.004);
    } catch (error) { this.reportAudioFailure('An audio cue failed; gameplay will continue silently.', error); }
  }

  get shouts(): boolean { return this.shoutsEnabled; }

  setShouts(enabled: boolean): void {
    this.shoutsEnabled = enabled;
    try { this.storage?.setItem(SHOUTS_STORAGE_KEY, enabled ? 'on' : 'off'); } catch { /* unavailable or quota-limited storage */ }
    if (enabled) return;
    for (const { source } of this.shouting) {
      try { source.stop(); } catch { /* already ended */ }
    }
    this.shouting = [];
  }

  /** The voice of a costume. Few at once, so that a brawl does not turn into a choir. */
  playShout(look: LookId, kind: ShoutKind): void {
    if (!this.shoutsEnabled || !this.context || !this.sfxBus || this.disposed || this.hidden ||
        this.currentSettings.muted || this.context.state !== 'running') return;
    const now = this.context.currentTime;
    this.shouting = this.shouting.filter(voice => voice.end > now);
    if (this.shouting.length >= SHOUT_VOICES + (kind === 'ko' ? 1 : 0)) return;
    const id: ShoutId = `${look}-${kind}`;
    const seconds = Math.max(...SHOUT_SOUNDS[id].layers.map(layer => (layer.start ?? 0) + layer.duration));
    try {
      playAudioBuffer(this.context, this.sfxBus, this.buffer(this.shoutBuffers, id, shoutSamples),
        (source, nodes) => {
          this.shouting.push({ source, end: now + seconds });
          this.track(source, nodes);
        }, now + 0.004);
    } catch (error) { this.reportAudioFailure('A shout failed; gameplay will continue silently.', error); }
  }

  /** The arena whose background is wanted, or none. */
  get ambience(): AmbienceId | null { return this.ambienceId; }

  /** Safe to call every frame: only a change of arena does anything. */
  setAmbience(arena: string | null): void {
    const id = isAmbienceId(arena) ? arena : null;
    if (id === this.ambienceId) return;
    this.ambienceId = id;
    this.playAmbience();
  }

  get musicScene(): MusicScene { return this.scene; }
  /** The song that plays, or that will play once it is rendered. */
  get musicSong(): SongId { return this.boss ? BOSS_SONG_ID : this.song; }

  /**
   * Fades the music to the level of the scene, gives each new match the next song of the
   * rotation and brings in the boss song. Safe to call every frame: only a real change does
   * anything. The boss song stays through the results until the lobby or the next match.
   */
  setMusicScene(scene: MusicScene, bossFight = false): void {
    const changed = scene !== this.scene;
    const newMatch = changed && scene === 'fight';
    const boss = scene !== 'lobby' && ((!newMatch && this.boss) || (scene === 'fight' && bossFight));
    if (!changed && boss === this.boss) return;
    if (changed) {
      if (this.scene === 'results') this.stopFlourish();
      this.scene = scene;
      this.applyMusicGain(MUSIC_FADE_SECONDS);
      this.applyAmbienceGain(MUSIC_FADE_SECONDS);
    }
    this.boss = boss;
    if (newMatch) this.takeMatchSong();
    this.playSong();
  }

  /** Changes the loop; the sound board uses it to audition a song. */
  selectSong(id: SongId): void {
    this.song = id;
    this.boss = false;
    this.playSong();
  }

  private unplayed(): SongId[] {
    return ROTATION_SONG_IDS.filter(id => !this.played.includes(id));
  }

  /** Every rotation song is played once before any repeats, and never twice in a row. */
  private takeMatchSong(): void {
    if (!this.unplayed().length) this.played = [];
    this.song = pickSong(this.random, this.unplayed(), this.matchSong, this.song);
    this.matchSong = this.song;
    this.played.push(this.song);
    try {
      this.storage?.setItem(MUSIC_SONG_KEY, this.song);
      this.storage?.setItem(MUSIC_PLAYED_KEY, JSON.stringify(this.played));
    } catch { /* unavailable or quota-limited storage */ }
  }

  /** Two-state form used by the online scene. */
  setMusicDucked(ducked: boolean): void {
    this.setMusicScene(ducked ? 'results' : 'fight');
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.target?.removeEventListener('keydown', this.onGesture);
    this.target?.removeEventListener('pointerdown', this.onGesture);
    this.target?.removeEventListener('touchstart', this.onGesture);
    this.page?.removeEventListener('visibilitychange', this.onVisibility);
    for (const [source, level] of this.loops) {
      try { source.onended = null; source.stop(); } catch { /* never started or already ended */ }
      try { source.disconnect(); level.disconnect(); } catch { /* already disconnected */ }
    }
    this.loops.clear();
    this.playing = null;
    this.ambiencePlaying = null;
    this.shouting = [];
    this.shoutBuffers.clear();
    try { this.ambienceBus?.disconnect(); } catch { /* already disconnected */ }
    this.ambienceBus = null;
    this.cueBuffers.clear();
    this.songBuffers.clear();
    for (const source of this.sources) {
      try { source.onended = null; source.stop(); } catch { /* one-shot may already have ended */ }
      try { source.disconnect(); } catch { /* already disconnected */ }
    }
    this.sources.clear();
    this.flourishSources.clear();
    for (const node of this.voiceNodes) {
      try { node.disconnect(); } catch { /* already disconnected */ }
    }
    this.voiceNodes.clear();
    for (const node of [this.musicBus, this.sfxBus, this.masterBus, this.driveBus, this.limiterNode]) {
      try { node?.disconnect(); } catch { /* already disconnected */ }
    }
    this.musicBus = this.sfxBus = this.masterBus = this.driveBus = null;
    this.limiterNode = null;
    const context = this.context;
    this.context = null;
    if (context) {
      try { void context.close().catch(() => undefined); } catch { /* unsupported/blocked context shutdown */ }
    }
  }

  private get hidden(): boolean { return this.page?.visibilityState === 'hidden'; }

  /** Fades out, forgets every effect and stops the clock, so that the loop waits where it was. */
  private silenceHidden(): void {
    const context = this.context;
    if (!context) return;
    this.applyGains();
    for (const source of this.sources) {
      try { source.onended = null; source.stop(); } catch { /* already ended */ }
      try { source.disconnect(); } catch { /* already disconnected */ }
    }
    for (const node of this.voiceNodes) {
      try { node.disconnect(); } catch { /* already disconnected */ }
    }
    this.sources.clear();
    this.voiceNodes.clear();
    this.flourishSources.clear();
    this.shouting = [];
    this.limiter.clear();
    setTimeout(() => {
      // The page may have come back, or the audio been disposed, during the fade.
      if (this.context !== context || !this.hidden) return;
      void context.suspend().catch(() => undefined);
    }, PAGE_FADE_MS);
  }

  private async resumeVisible(): Promise<void> {
    const context = this.context;
    if (!context) return;
    this.applyGains();
    try {
      // Always asked: a suspend that is still pending would otherwise win.
      await context.resume();
    } catch (error) {
      this.reportAudioFailure('Audio did not resume; the next key or tap tries again.', error);
      return;
    }
    if (this.context === context && !this.hidden && context.state === 'running') this.startAudio();
  }

  private startAudio(): void {
    this.playSong();
    this.playAmbience();
    // Only the game's own renderer has a worker to warm up. Songs are rendered when first
    // needed, so that the ones not heard take no memory.
    if (this.songRenderer === songSamples) {
      prepareSounds([
        ...(Object.keys(CUE_SOUNDS) as AudioCue[]).map(id => ({ kind: 'cue' as const, id })),
        ...SHOUT_IDS.map(id => ({ kind: 'shout' as const, id })),
      ]);
    }
  }

  private buffer<K>(cache: Map<K, AudioBuffer>, key: K, samples: (key: K) => Float32Array): AudioBuffer {
    let buffer = cache.get(key);
    if (!buffer) {
      const data = samples(key);
      buffer = this.context!.createBuffer(1, data.length, SAMPLE_RATE);
      buffer.getChannelData(0).set(data);
      cache.set(key, buffer);
    }
    return buffer;
  }

  /** Starts the chosen song when it is rendered; until then the previous one keeps playing. */
  private playSong(): void {
    const id = this.musicSong;
    if (!this.context || this.disposed || this.hidden || this.context.state !== 'running' ||
        this.playing?.id === id || this.requestedSong === id) return;
    const failed = (error: unknown): void => {
      this.requestedSong = null;
      this.reportAudioFailure('Music playback failed; gameplay will continue silently.', error);
    };
    const start = (samples: Float32Array): void => {
      if (this.requestedSong === id) this.requestedSong = null;
      // A later choice or a shutdown may have overtaken the render.
      if (this.disposed || this.musicSong !== id || this.playing?.id === id) return;
      try { this.startLoop(id, this.buffer(this.songBuffers, id, () => samples)); }
      catch (error) { failed(error); }
    };
    try {
      this.requestedSong = id;
      const samples = this.songBuffers.get(id)?.getChannelData(0) ?? this.songRenderer(id);
      if (samples instanceof Float32Array) start(samples);
      else void samples.then(start, failed);
    } catch (error) { failed(error); }
  }

  private startLoop(id: SongId, buffer: AudioBuffer): void {
    const context = this.context!;
    const now = context.currentTime;
    const source = context.createBufferSource();
    const level = context.createGain();
    source.buffer = buffer;
    source.loop = true;
    source.connect(level);
    level.connect(this.musicBus!);
    level.gain.setValueAtTime(0.0001, now);
    level.gain.linearRampToValueAtTime(1, now + SONG_CHANGE_SECONDS);
    source.onended = () => {
      this.loops.delete(source);
      try { source.disconnect(); level.disconnect(); } catch { /* already disconnected */ }
    };
    const old = this.playing;
    if (old) {
      old.level.gain.cancelScheduledValues(now);
      old.level.gain.setTargetAtTime(0, now, SONG_CHANGE_SECONDS / 4);
      old.source.stop(now + SONG_CHANGE_SECONDS);
    }
    this.loops.set(source, level);
    this.playing = { id, source, level };
    // A source keeps its own buffer; a song heard again is copied from the rendered samples.
    for (const key of this.songBuffers.keys()) if (key !== id) this.songBuffers.delete(key);
    source.start(now);
  }

  /** Starts the arena's loop once it is rendered and fades the previous one out. */
  private playAmbience(): void {
    const id = this.ambienceId;
    const context = this.context;
    if (!context || this.disposed || this.hidden || context.state !== 'running') return;
    if (id === null) { this.stopAmbience(); return; }
    if (this.ambiencePlaying?.id === id || this.ambienceRequested === id) return;
    const failed = (error: unknown): void => {
      this.ambienceRequested = null;
      this.reportAudioFailure('Arena sounds failed; gameplay will continue silently.', error);
    };
    const start = (samples: Float32Array): void => {
      if (this.ambienceRequested === id) this.ambienceRequested = null;
      // A later choice or a shutdown may have overtaken the render.
      if (this.disposed || this.context !== context || this.ambienceId !== id || this.ambiencePlaying?.id === id) return;
      try {
        this.stopAmbience();
        if (!this.ambienceBus) {
          this.ambienceBus = context.createGain();
          this.ambienceBus.connect(this.masterBus!);
          this.ambienceBus.gain.setValueAtTime(AMBIENCE_BUS_LEVEL * AMBIENCE_SCENE_LEVELS[this.scene], context.currentTime);
        }
        const source = context.createBufferSource();
        const level = context.createGain();
        const buffer = context.createBuffer(1, samples.length, SAMPLE_RATE);
        buffer.getChannelData(0).set(samples);
        source.buffer = buffer;
        source.loop = true;
        source.connect(level);
        level.connect(this.ambienceBus);
        level.gain.setValueAtTime(0.0001, context.currentTime);
        level.gain.linearRampToValueAtTime(1, context.currentTime + AMBIENCE_FADE_SECONDS);
        source.onended = () => {
          this.loops.delete(source);
          try { source.disconnect(); level.disconnect(); } catch { /* already disconnected */ }
        };
        this.loops.set(source, level);
        this.ambiencePlaying = { id, source, level };
        source.start(context.currentTime);
      } catch (error) { failed(error); }
    };
    try {
      this.ambienceRequested = id;
      const samples = this.ambienceRenderer(id);
      if (samples instanceof Float32Array) start(samples);
      else void samples.then(start, failed);
    } catch (error) { failed(error); }
  }

  private stopAmbience(): void {
    const old = this.ambiencePlaying;
    if (!old) return;
    this.ambiencePlaying = null;
    const now = this.context!.currentTime;
    old.level.gain.cancelScheduledValues(now);
    old.level.gain.setTargetAtTime(0, now, AMBIENCE_FADE_SECONDS / 4);
    old.source.stop(now + AMBIENCE_FADE_SECONDS);
  }

  private applyAmbienceGain(timeConstant: number): void {
    const gain = this.ambienceBus?.gain;
    if (!gain) return;
    const now = this.context?.currentTime ?? 0;
    gain.cancelScheduledValues(now);
    gain.setTargetAtTime(AMBIENCE_BUS_LEVEL * AMBIENCE_SCENE_LEVELS[this.scene], now, timeConstant);
  }

  private track(source: AudioScheduledSourceNode, ownedNodes: readonly AudioNode[] = []): void {
    this.sources.add(source);
    for (const node of ownedNodes) this.voiceNodes.add(node);
    const ended = source.onended;
    source.onended = event => {
      this.sources.delete(source);
      this.flourishSources.delete(source);
      try { source.disconnect(); } catch { /* already disconnected */ }
      for (const node of ownedNodes) {
        this.voiceNodes.delete(node);
        try { node.disconnect(); } catch { /* already disconnected */ }
      }
      ended?.call(source, event);
    };
  }

  private stopFlourish(): void {
    for (const source of this.flourishSources) {
      // stop() before the start time cancels a queued note; onended then releases its nodes.
      try { source.stop(); } catch { /* already ended */ }
    }
    this.flourishSources.clear();
    this.limiter.release(RESULT_CUES);
  }

  private applyMusicGain(timeConstant: number): void {
    const gain = this.musicBus?.gain;
    if (!gain) return;
    const now = this.context?.currentTime ?? 0;
    gain.cancelScheduledValues(now);
    gain.setTargetAtTime(MUSIC_BUS_LEVEL * MUSIC_SCENE_LEVELS[this.scene], now, timeConstant);
  }

  /** `immediate` sets the levels of a new graph, so it never starts at unity. */
  private applyGains(immediate = false): void {
    const now = this.context?.currentTime ?? 0;
    const set = (gain: AudioParam | undefined, value: number, timeConstant: number): void => {
      if (!gain) return;
      gain.cancelScheduledValues(now);
      if (immediate) gain.setValueAtTime(value, now);
      else gain.setTargetAtTime(value, now, timeConstant);
    };
    set(this.masterBus?.gain, this.currentSettings.muted || this.hidden ? 0 : this.currentSettings.volume, 0.018);
    set(this.sfxBus?.gain, SFX_BUS_LEVEL, 0.015);
    if (immediate) set(this.musicBus?.gain, MUSIC_BUS_LEVEL * MUSIC_SCENE_LEVELS[this.scene], 0);
    else this.applyMusicGain(0.04);
  }

  private persist(): void {
    try { this.storage?.setItem(AUDIO_SETTINGS_KEY, JSON.stringify(this.currentSettings)); } catch { /* unavailable or quota-limited storage */ }
  }

  private reportAudioFailure(message: string, error?: unknown): void {
    if (this.audioFailureReported) return;
    this.audioFailureReported = true;
    console.warn(`TurenkiFight audio: ${message}`, error ?? '');
  }
}
