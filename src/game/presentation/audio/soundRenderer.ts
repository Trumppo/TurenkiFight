/** Turns a cue or a song into samples at its mix loudness. Pure: runs in a worker or a test. */
import type { AudioCue } from './cueBridge';
import { SONGS, renderSong, type SongId } from './songs';
import { CUE_SOUNDS } from './soundBank';
import { SAMPLE_RATE, levelGain, renderLayers } from './synthKit';

export type RenderJob = { readonly kind: 'cue'; readonly id: AudioCue } | { readonly kind: 'song'; readonly id: SongId };

/** Whole-loop RMS of every song, so that a change of song is not a change of volume. */
export const SONG_LOUDNESS = 0.14;

export function renderSound(job: RenderJob): Float32Array {
  let samples: Float32Array;
  let gain: number;
  if (job.kind === 'cue') {
    samples = renderLayers(CUE_SOUNDS[job.id].layers);
    gain = levelGain(samples, CUE_SOUNDS[job.id].level);
  } else {
    samples = renderSong(SONGS.find(song => song.id === job.id)!);
    gain = levelGain(samples, SONG_LOUDNESS, samples.length / SAMPLE_RATE);
  }
  for (let i = 0; i < samples.length; i++) samples[i] *= gain;
  return samples;
}
