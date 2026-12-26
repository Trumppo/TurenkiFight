import { describe, expect, it } from 'vitest';
import { MUSIC_SONG_KEY } from '../src/game/presentation/audio/audioDirector';
import type { AudioCue } from '../src/game/presentation/audio/cueBridge';
import { CUE_SOUNDS } from '../src/game/presentation/audio/soundBank';
import { renderSound } from '../src/game/presentation/audio/soundRenderer';
import { ROTATION_SONG_IDS, SONGS, SONG_IDS, type SongId } from '../src/game/presentation/audio/songs';
import { SAMPLE_RATE, loudestRms, peakOf } from '../src/game/presentation/audio/synthKit';
import { cueSeconds } from '../src/game/presentation/audio/voiceLimiter';
import { MemoryStorage, testDirector, unlockedDirector } from './fakeAudio';

const CUES = Object.keys(CUE_SOUNDS) as AudioCue[];
const rendered = new Map(CUES.map(cue => [cue, renderSound({ kind: 'cue', id: cue })]));
const rms = (cue: AudioCue): number => loudestRms(rendered.get(cue)!);

/** Deterministic stand-in for Math.random. */
function sequence(): () => number {
  let seed = 7;
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 0x100000000;
}

describe('layered sound bank', () => {
  it('renders every cue deterministically, audibly and inside full scale', () => {
    for (const cue of CUES) {
      const samples = rendered.get(cue)!;
      expect(samples.every(Number.isFinite), cue).toBe(true);
      expect(peakOf(samples), cue).toBeGreaterThan(0.09);
      expect(peakOf(samples), cue).toBeLessThanOrEqual(0.97 + 1e-6);
      expect(Math.abs(samples.length / SAMPLE_RATE - cueSeconds(cue)), cue).toBeLessThan(0.001);
      // Ends in silence, so nothing clicks when a voice stops.
      expect(Math.abs(samples[samples.length - 1]!), cue).toBeLessThan(0.01);
    }
    expect(renderSound({ kind: 'cue', id: 'hit' })).toEqual(rendered.get('hit'));
  });

  it('builds every effect from several layers and no two cues alike', () => {
    for (const cue of CUES) expect(CUE_SOUNDS[cue].layers.length, cue).toBeGreaterThanOrEqual(2);
    expect(new Set(CUES.map(cue => JSON.stringify(CUE_SOUNDS[cue].layers))).size).toBe(CUES.length);
  });

  it('keeps the layers the owner chose for punch, heavy hit, throw and knockout', () => {
    expect(CUE_SOUNDS.hit.layers.map(layer => [layer.source, layer.duration]))
      .toEqual([['noise', 0.022], ['sine', 0.16], ['noise', 0.11]]);
    expect(CUE_SOUNDS['heavy-hit'].layers).toHaveLength(5);
    expect(CUE_SOUNDS['body-throw'].layers).toHaveLength(4);
    expect(CUE_SOUNDS.ko.layers).toHaveLength(7);
    expect([CUE_SOUNDS.hit.level, CUE_SOUNDS['heavy-hit'].level, CUE_SOUNDS['body-throw'].level, CUE_SOUNDS.ko.level])
      .toEqual([0.22, 0.3, 0.17, 0.3]);
  });

  it('keeps movement quieter than blows and heavier blows longer', () => {
    for (const movement of ['jump', 'land', 'guard', 'grab'] as const) {
      expect(rms(movement), movement).toBeLessThan(rms('hit'));
    }
    expect(rms('hit')).toBeLessThan(rms('heavy-hit'));
    expect(cueSeconds('hit')).toBeLessThan(cueSeconds('kick'));
    expect(cueSeconds('kick')).toBeLessThan(cueSeconds('heavy-hit'));
    expect(cueSeconds('heavy-hit')).toBeLessThan(cueSeconds('ko'));
  });

  it('keeps the three songs the owner chose first in the list', () => {
    expect(SONG_IDS.slice(0, 3)).toEqual(['asemalaituri', 'mopokuja', 'torikahakka']);
    expect(SONGS.map(song => song.id)).toEqual(SONG_IDS);
  });

  // One test per song: together they take longer than one test may.
  it.each(SONG_IDS)('renders %s as a loop at the common loudness', id => {
    const samples = renderSound({ kind: 'song', id });
    expect(samples.length / SAMPLE_RATE).toBeGreaterThan(20);
    expect(peakOf(samples)).toBeLessThanOrEqual(0.97 + 1e-6);
    expect(loudestRms(samples, samples.length / SAMPLE_RATE)).toBeCloseTo(0.14, 2);
  });
});

describe('audible mix and output safety', () => {
  it('raises the default levels from about -35 dBFS into the audible range', async () => {
    const { context, director } = await unlockedDirector();
    const [master, music, sfx] = context.gains;
    director.playCue('hit');
    const voice = context.effects()[0]!;
    const peak = peakOf(voice.buffer!.getChannelData()) * sfx!.gain.value * master!.gain.value;
    expect(20 * Math.log10(peak)).toBeGreaterThan(-14);
    expect(20 * Math.log10(peak)).toBeLessThan(-3);
    // Whole-loop loudness of the music in a fight: under the blows, but clearly there.
    director.setMusicScene('fight');
    const fight = 20 * Math.log10(0.14 * music!.gain.value * master!.gain.value);
    expect(fight).toBeGreaterThan(-30);
    expect(fight).toBeLessThan(-22);
    director.dispose();
  });

  it('sends everything through a soft limiter that cannot reach full scale', async () => {
    const { context, director } = await unlockedDirector();
    const [master] = context.gains;
    const drive = context.gains[3]!;
    const shaper = context.shapers[0]!;
    expect(master!.connections).toEqual([drive]);
    expect(drive.connections).toEqual([shaper]);
    expect(shaper.connections).toEqual([context.destination]);
    const curve = shaper.curve!;
    const span = 1 / drive.gain.value;
    const at = (value: number): number => curve[Math.round((value / span + 1) / 2 * (curve.length - 1))]!;
    expect(at(0)).toBe(0);
    for (const value of [-0.6, -0.25, 0.25, 0.6]) expect(at(value)).toBeCloseTo(value, 2);
    for (let i = 1; i < curve.length; i++) expect(curve[i]!).toBeGreaterThanOrEqual(curve[i - 1]!);
    expect(peakOf(curve)).toBeLessThan(0.99);
    director.dispose();
  });
});

describe('match music', () => {
  const songOf = (director: { musicSong: SongId }): SongId => director.musicSong;

  it('loops one of the rotation songs in the lobby', async () => {
    const { context, director } = await unlockedDirector();
    expect(ROTATION_SONG_IDS).toContain(songOf(director));
    expect(context.music()).toHaveLength(1);
    expect(context.music()[0]!.loop).toBe(true);
    await director.unlock();
    director.setMusicScene('lobby');
    expect(context.music()).toHaveLength(1);
    director.dispose();
  });

  it('changes the song for every match and never repeats the previous one', async () => {
    const { context, director } = await unlockedDirector({ random: sequence() });
    const matches: SongId[] = [];
    for (let match = 0; match < 40; match++) {
      const before = songOf(director);
      director.setMusicScene('fight');
      matches.push(songOf(director));
      expect(songOf(director)).not.toBe(before);
      const playing = context.music().length;
      // The same match: per-frame calls, the results and the return to the lobby keep the song.
      director.setMusicScene('fight');
      director.setMusicScene('results');
      if (match % 2) director.setMusicScene('lobby');
      expect(context.music()).toHaveLength(playing);
      expect(songOf(director)).toBe(matches.at(-1));
    }
    matches.slice(1).forEach((song, index) => expect(song).not.toBe(matches[index]));
    expect(new Set(matches).size).toBe(ROTATION_SONG_IDS.length);
    // Every replaced loop was told to stop; only the last one still runs.
    expect(context.music().filter(source => source.stops.length === 0)).toHaveLength(1);
    director.dispose();
  });

  it('remembers the last match song over a reload', async () => {
    const storage = new MemoryStorage();
    const first = await unlockedDirector({ storage, random: () => 0 });
    first.director.setMusicScene('fight');
    const last = first.director.musicSong;
    expect(storage.getItem(MUSIC_SONG_KEY)).toBe(last);
    first.director.dispose();
    for (const value of [0, 0.5, 0.999]) {
      const storageCopy = new MemoryStorage();
      storageCopy.setItem(MUSIC_SONG_KEY, last);
      const next = testDirector({ storage: storageCopy, random: () => value });
      next.director.setMusicScene('fight');
      expect(next.director.musicSong).not.toBe(last);
      next.director.dispose();
    }
  });

  it('keeps the old song until the new one is rendered and drops a superseded render', async () => {
    const waiting = new Map<SongId, (samples: Float32Array) => void>();
    // The lobby song, the first match and the second match, in that order.
    const picks = [0, 0, 0.99];
    const { context, director } = await unlockedDirector({
      random: () => picks.shift()!,
      songRenderer: id => new Promise<Float32Array>(resolve => waiting.set(id, resolve)),
    });
    expect(context.music()).toHaveLength(0);
    const lobby = director.musicSong;
    waiting.get(lobby)!(new Float32Array(64));
    await Promise.resolve();
    expect(context.music()).toHaveLength(1);
    director.setMusicScene('fight');
    const first = director.musicSong;
    expect(context.music()[0]!.stops).toHaveLength(0);
    director.setMusicScene('lobby');
    director.setMusicScene('fight');
    const second = director.musicSong;
    waiting.get(first)!(new Float32Array(64));
    await Promise.resolve();
    // `first` was replaced before it arrived, so it is never started.
    expect(new Set([lobby, first, second]).size).toBe(3);
    expect(context.music()).toHaveLength(1);
    director.dispose();
    waiting.get(second)!(new Float32Array(64));
    await Promise.resolve();
    expect(context.music()).toHaveLength(1);
  });
});
