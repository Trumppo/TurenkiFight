import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MUSIC_PLAYED_KEY, MUSIC_SONG_KEY } from '../src/game/presentation/audio/audioDirector';
import {
  BOSS_SONG_ID, ROTATION_SONG_IDS, SONGS, SONG_IDS, stepSeconds, stepTime, type Song, type SongId,
} from '../src/game/presentation/audio/songs';
import { MemoryStorage, testDirector, unlockedDirector } from './fakeAudio';

const ORIGINAL: readonly SongId[] = ['asemalaituri', 'mopokuja', 'torikahakka'];
const ADDED: readonly SongId[] = ['hiidenjoki', 'yovuoro', 'kalpalinna', 'mesku', 'valitunti', 'tyovaentalo'];
const songOf = (id: SongId): Song => SONGS.find(song => song.id === id)!;

/** Deterministic stand-in for Math.random. */
function sequence(seed = 11): () => number {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 0x100000000;
}

describe('more songs', () => {
  it('adds six rotation songs and a boss song with their own names', () => {
    expect(SONG_IDS).toEqual([...ORIGINAL, ...ADDED, BOSS_SONG_ID]);
    expect(SONGS.map(song => song.id)).toEqual(SONG_IDS);
    expect(ROTATION_SONG_IDS).toEqual([...ORIGINAL, ...ADDED]);
    expect(new Set(SONGS.map(song => song.title)).size).toBe(SONGS.length);
    for (const song of SONGS) expect(song.description, song.id).toContain(`${song.tempoBpm} BPM`);
  });

  it('gives every song its own key, tempo, groove and melody', () => {
    const differs = (pick: (song: Song) => unknown): number => new Set(SONGS.map(song => JSON.stringify(pick(song)))).size;
    expect(differs(song => song.a[0]!.chord)).toBe(SONGS.length);
    expect(differs(song => song.tempoBpm)).toBe(SONGS.length);
    expect(differs(song => [song.drums.kick, song.drums.snare, song.drums.hat, song.swing ?? 0])).toBe(SONGS.length);
    expect(differs(song => song.bass)).toBe(SONGS.length);
    // No bar of melody is shared between two songs.
    const owner = new Map<string, SongId>();
    for (const song of SONGS) {
      for (const { melody } of [...song.a, ...song.b]) {
        expect(owner.get(melody) ?? song.id, melody).toBe(song.id);
        owner.set(melody, song.id);
      }
    }
  });

  it('writes only chords the synthesizer can sound', () => {
    for (const song of SONGS) {
      for (const { chord } of [...song.a, ...song.b]) expect(chord, song.id).toMatch(/^[A-G]#?m?$/);
    }
  });

  it('makes the boss song the fastest and the busiest', () => {
    const boss = songOf(BOSS_SONG_ID);
    for (const id of ROTATION_SONG_IDS) expect(boss.tempoBpm, id).toBeGreaterThan(songOf(id).tempoBpm);
    expect(boss.drums.hat).toBe('x'.repeat(16));
  });

  it('swings only the off-beats of a shuffle and keeps the beats on the grid', () => {
    const shuffle = songOf('mesku');
    const straight = songOf('asemalaituri');
    expect(shuffle.swing).toBeGreaterThan(0);
    for (let index = 0; index <= 32; index++) {
      expect(stepTime(straight, index)).toBeCloseTo(index * stepSeconds(straight), 10);
      if (index % 4 === 0) expect(stepTime(shuffle, index)).toBeCloseTo(index * stepSeconds(shuffle), 10);
      if (index % 4 === 2) expect(stepTime(shuffle, index)).toBeGreaterThan(index * stepSeconds(shuffle));
      if (index) expect(stepTime(shuffle, index)).toBeGreaterThan(stepTime(shuffle, index - 1));
    }
  });

  it('records the new songs as original CC0 work', () => {
    for (const path of ['LICENSE-ASSETS', 'audio-lab/SOURCES.md']) {
      const text = readFileSync(path, 'utf8').replace(/\s+/g, ' ');
      for (const id of [...ADDED, BOSS_SONG_ID]) expect(text, `${path}: ${id}`).toContain(songOf(id).title);
    }
  });
});

describe('match song rotation', () => {
  const playMatch = (director: { setMusicScene(scene: 'fight' | 'results'): void; musicSong: SongId }): SongId => {
    director.setMusicScene('fight');
    const song = director.musicSong;
    director.setMusicScene('results');
    return song;
  };

  it('plays every rotation song once before any of them repeats', async () => {
    for (const seed of [1, 11, 4242, 90001]) {
      const { director } = await unlockedDirector({ random: sequence(seed) });
      const count = ROTATION_SONG_IDS.length;
      const matches = Array.from({ length: count * 4 }, () => playMatch(director));
      for (let round = 0; round < 4; round++) {
        expect([...matches.slice(round * count, (round + 1) * count)].sort(), `seed ${seed} round ${round}`)
          .toEqual([...ROTATION_SONG_IDS].sort());
      }
      matches.slice(1).forEach((song, index) => expect(song).not.toBe(matches[index]));
      expect(matches).not.toContain(BOSS_SONG_ID);
      director.dispose();
    }
  });

  it('carries on the same round after a reload', async () => {
    const storage = new MemoryStorage();
    const heard: SongId[] = [];
    // One match per page load.
    for (let load = 0; load < ROTATION_SONG_IDS.length; load++) {
      const { director } = testDirector({ storage, random: sequence(100 + load) });
      heard.push(playMatch(director));
      director.dispose();
    }
    expect([...heard].sort()).toEqual([...ROTATION_SONG_IDS].sort());
  });

  it('starts a fresh round when the stored list is broken', () => {
    for (const stored of ['nonsense', '{}', '["gone","boss",7]', JSON.stringify(ROTATION_SONG_IDS)]) {
      const storage = new MemoryStorage();
      storage.setItem(MUSIC_PLAYED_KEY, stored);
      const { director } = testDirector({ storage, random: sequence() });
      expect(ROTATION_SONG_IDS, stored).toContain(playMatch(director));
      expect(JSON.parse(storage.getItem(MUSIC_PLAYED_KEY)!), stored).toHaveLength(1);
      director.dispose();
    }
  });
});

describe('boss music', () => {
  it('takes over while the boss fights and returns the match song to the lobby', async () => {
    const storage = new MemoryStorage();
    const { context, director } = await unlockedDirector({ storage, random: sequence() });
    director.setMusicScene('fight');
    const match = director.musicSong;
    const played = storage.getItem(MUSIC_PLAYED_KEY);
    director.setMusicScene('fight', true);
    expect(director.musicSong).toBe(BOSS_SONG_ID);
    const loops = context.music().length;
    // Per-frame calls, a dead boss with minions left and the results keep it going.
    director.setMusicScene('fight', true);
    director.setMusicScene('fight');
    director.setMusicScene('results');
    expect(director.musicSong).toBe(BOSS_SONG_ID);
    expect(context.music()).toHaveLength(loops);
    director.setMusicScene('lobby');
    expect(director.musicSong).toBe(match);
    expect(context.music()).toHaveLength(loops + 1);
    // The boss song is no part of the rotation or of its memory.
    expect(storage.getItem(MUSIC_SONG_KEY)).toBe(match);
    expect(storage.getItem(MUSIC_PLAYED_KEY)).toBe(played);
    director.dispose();
  });

  it('gives a rematch straight from the results an ordinary song again', async () => {
    const { director } = await unlockedDirector({ random: sequence() });
    director.setMusicScene('fight', true);
    expect(director.musicSong).toBe(BOSS_SONG_ID);
    director.setMusicScene('results');
    director.setMusicScene('fight');
    expect(ROTATION_SONG_IDS).toContain(director.musicSong);
    director.dispose();
  });

  it('ignores a boss outside a fight', async () => {
    const { director } = await unlockedDirector({ random: sequence() });
    director.setMusicScene('lobby', true);
    director.setMusicScene('results', true);
    expect(director.musicSong).not.toBe(BOSS_SONG_ID);
    director.dispose();
  });

  it('is asked for by both the local and the online scene', () => {
    for (const scene of ['StationScene', 'OnlineScene']) {
      const source = readFileSync(`src/game/presentation/${scene}.ts`, 'utf8');
      expect(source, scene).toMatch(/setMusicScene\([\s\S]{0,200}?bossView\([^)]*\)\.kind !== 'none'/);
    }
  });
});
