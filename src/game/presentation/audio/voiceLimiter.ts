import { PLACEHOLDER_CUE_ASSETS } from './audioAssets';
import type { AudioCue } from './cueBridge';
import { CUE_LIMITS, VOICE_CAPS } from './mixLevels';

/** Length of one playing of a cue, delayed and melodic notes included. */
export function cueSeconds(cue: AudioCue): number {
  const asset = PLACEHOLDER_CUE_ASSETS[cue];
  if (asset.kind === 'sample') return asset.buffer.duration / (asset.playbackRate ?? 1);
  return Math.max(0, ...(asset.notes ?? []).map(note => note.offset)) + asset.shape.duration;
}

type Playing = { readonly cue: AudioCue; readonly start: number; readonly end: number };

/**
 * Keeps eight fighters from stacking sounds into noise: the same cue is not
 * retriggered at once or piled up, and the less important sounds give way when
 * many are playing. Works on audio-clock times, so it needs no callbacks.
 */
export class VoiceLimiter {
  private playing: Playing[] = [];

  admit(cue: AudioCue, now: number, start = now): boolean {
    this.playing = this.playing.filter(item => item.end > now);
    const { priority, voices, gap } = CUE_LIMITS[cue];
    const same = this.playing.filter(item => item.cue === cue);
    if (same.length >= voices || same.some(item => start - item.start < gap - 1e-9) ||
        this.playing.length >= VOICE_CAPS[priority]) return false;
    this.playing.push({ cue, start, end: start + cueSeconds(cue) });
    return true;
  }

  /** When the last playing of `cue` ends, or `now` if it is silent. */
  endOf(cue: AudioCue, now: number): number {
    return Math.max(now, ...this.playing.filter(item => item.cue === cue).map(item => item.end));
  }

  /** Frees the places of cues that were stopped early. */
  release(cues: ReadonlySet<AudioCue>): void {
    this.playing = this.playing.filter(item => !cues.has(item.cue));
  }
}
