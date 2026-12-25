import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { renderEffect, type EffectId } from '../src/dev/audioLab/effects';
import { SONGS, parseMelody, renderSong, songSeconds } from '../src/game/presentation/audio/songs';
import { SAMPLE_RATE, encodeWav, levelGain, loudestRms, peakOf } from '../src/game/presentation/audio/synthKit';

const EFFECT_IDS: readonly EffectId[] = ['punch', 'heavy', 'throw', 'ko'];

describe('audio candidates', () => {
  it('renders every generated effect deterministically, audibly and with finite samples', () => {
    for (const id of EFFECT_IDS) {
      const samples = renderEffect(id);
      expect(renderEffect(id), id).toEqual(samples);
      expect(samples.every(Number.isFinite), id).toBe(true);
      expect(peakOf(samples), id).toBeGreaterThan(0.3);
    }
    expect(renderEffect('ko').length).toBeGreaterThan(renderEffect('heavy').length);
    expect(renderEffect('heavy').length).toBeGreaterThan(renderEffect('punch').length);
  });

  it('brings a quiet sound up to the target without passing the peak ceiling', () => {
    const quiet = renderEffect('punch').map(value => value * 0.02);
    const gain = levelGain(quiet, 0.22);
    expect(peakOf(quiet) * gain).toBeLessThanOrEqual(0.97 + 1e-6);
    expect(loudestRms(quiet) * gain).toBeGreaterThan(loudestRms(quiet) * 10);
  });

  it('writes a 16-bit mono WAV file', () => {
    const bytes = encodeWav(new Float32Array([0, 1, -1]));
    expect(String.fromCharCode(...bytes.slice(0, 4))).toBe('RIFF');
    expect(bytes.length).toBe(44 + 6);
    const view = new DataView(bytes.buffer);
    expect(view.getUint32(24, true)).toBe(SAMPLE_RATE);
    expect(view.getInt16(46, true)).toBe(32767);
  });

  it('has three brisk songs with eight-bar A and B sections and every part', () => {
    expect(SONGS).toHaveLength(3);
    for (const song of SONGS) {
      expect(song.tempoBpm, song.id).toBeGreaterThanOrEqual(140);
      expect([song.a.length, song.b.length], song.id).toEqual([8, 8]);
      for (const pattern of Object.values(song.drums)) expect(pattern, song.id).toMatch(/^[x.]{16}$/);
      expect(song.bass.split(' '), song.id).toHaveLength(16);
      const notes = [...song.a, ...song.b].map(bar => parseMelody(bar.melody));
      expect(notes.every(bar => bar.length >= 4), song.id).toBe(true);
      // The B section is its own melody, not a repeat of A.
      expect(song.b.map(bar => bar.melody)).not.toEqual(song.a.map(bar => bar.melody));
    }
    expect(new Set(SONGS.map(song => JSON.stringify(song.a))).size).toBe(3);
  });

  it('renders each song to exactly one loop that stays within full scale', () => {
    for (const song of SONGS) {
      const samples = renderSong(song);
      expect(samples.length, song.id).toBe(Math.round(songSeconds(song) * SAMPLE_RATE));
      expect(peakOf(samples), song.id).toBeLessThanOrEqual(1);
      expect(peakOf(samples), song.id).toBeGreaterThan(0.5);
    }
  });

  it('lists every committed sample with its source and keeps the page out of the game build', () => {
    const sources = readFileSync('audio-lab/SOURCES.md', 'utf8');
    for (const effect of EFFECT_IDS) {
      for (const n of [1, 2, 3]) {
        expect(existsSync(`audio-lab/samples/${effect}-b${n}.ogg`)).toBe(true);
        expect(sources).toContain(`${effect}-b${n}.ogg`);
      }
    }
    expect(sources).toContain('music-cc0-level1.ogg');
    expect(readFileSync('vite.config.ts', 'utf8')).not.toContain('audio-lab');
  });
});
