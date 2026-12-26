/** Turns a cue or a song into samples at its mix loudness. Pure: runs in a worker or a test. */
import { renderAmbience, type AmbienceId } from './ambience';
import type { AudioCue } from './cueBridge';
import { SHOUT_SOUNDS, type ShoutId } from './shoutBank';
import { SONGS, renderSong, type SongId } from './songs';
import { CUE_SOUNDS } from './soundBank';
import { SAMPLE_RATE, levelGain, renderLayers } from './synthKit';

export type RenderJob =
  | { readonly kind: 'cue'; readonly id: AudioCue }
  | { readonly kind: 'shout'; readonly id: ShoutId }
  | { readonly kind: 'song'; readonly id: SongId }
  | { readonly kind: 'ambience'; readonly id: AmbienceId };

/** Whole-loop RMS of every song, so that a change of song is not a change of volume. */
export const SONG_LOUDNESS = 0.14;

export function renderSound(job: RenderJob): Float32Array {
  // Levelled by its own renderer.
  if (job.kind === 'ambience') return renderAmbience(job.id);
  let samples: Float32Array;
  let gain: number;
  if (job.kind !== 'song') {
    const sound = job.kind === 'cue' ? CUE_SOUNDS[job.id] : SHOUT_SOUNDS[job.id];
    samples = renderLayers(sound.layers);
    gain = levelGain(samples, sound.level);
  } else {
    samples = renderSong(SONGS.find(song => song.id === job.id)!);
    gain = levelGain(samples, SONG_LOUDNESS, samples.length / SAMPLE_RATE);
  }
  for (let i = 0; i < samples.length; i++) samples[i] *= gain;
  return samples;
}
