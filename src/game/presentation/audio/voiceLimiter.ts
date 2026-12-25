import type { AudioCue } from './cueBridge';
import { CUE_LIMITS, VOICE_CAPS } from './mixLevels';
import { CUE_SOUNDS } from './soundBank';

/** Length of one playing of a cue, delayed layers included. */
export function cueSeconds(cue: AudioCue): number {
  return Math.max(...CUE_SOUNDS[cue].layers.map(layer => (layer.start ?? 0) + layer.duration));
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

  /** Forgets everything that was playing or queued. */
  clear(): void {
    this.playing = [];
  }

  /** Frees the places of cues that were stopped early. */
  release(cues: ReadonlySet<AudioCue>): void {
    this.playing = this.playing.filter(item => !cues.has(item.cue));
  }
}
