import { TICK_RATE } from '../simulation/step';

/**
 * When an input frame is sent, which tick it should be for, so that it reaches
 * the server before that tick is consumed. Only timing: the server's window and
 * the protocol are unchanged.
 */
export const LEAD_MARGIN_MIN_TICKS = 2;
export const LEAD_MARGIN_MAX_TICKS = 5;
/** Longest a client runs ahead of the latest snapshot (0.8 s). */
export const MAX_AHEAD_TICKS = 48;
const WINDOW_MS = 1000;
/** A drop this large is not jitter: the server's clock stood still or runs slow. */
const RESET_TICKS = 8;
/** Without fresh snapshots the estimate stops instead of running away. */
const MAX_EXTRAPOLATE_MS = 200;
const TICKS_PER_MS = TICK_RATE / 1000;

/** The server's next tick as last heard, from the least delayed recent snapshot. */
export class ServerClockEstimate {
  private samples: { offset: number; at: number }[] = [];
  private latestAt = 0;

  reset(): void {
    this.samples = [];
  }

  observe(tick: number, at: number): void {
    const offset = tick - at * TICKS_PER_MS;
    this.samples = this.samples.filter(sample => at - sample.at <= WINDOW_MS && sample.offset - offset <= RESET_TICKS);
    this.samples.push({ offset, at });
    this.latestAt = at;
  }

  tickAt(now: number): number | null {
    if (this.samples.length === 0) return null;
    const offset = Math.max(...this.samples.map(sample => sample.offset));
    return offset + Math.min(now, this.latestAt + MAX_EXTRAPOLATE_MS) * TICKS_PER_MS;
  }
}

/**
 * The smallest recent round trip. Answers held up by a stall arrive late all at
 * once, and an average would send input far into the future after one.
 */
export function baseRtt(samples: readonly number[]): number {
  return samples.length === 0 ? 0 : Math.min(...samples);
}

/** Spare ticks on top of the round trip: more the more the round trip varies. */
export function leadMarginTicks(rttSamples: readonly number[]): number {
  if (rttSamples.length === 0) return LEAD_MARGIN_MIN_TICKS;
  const sorted = [...rttSamples].sort((a, b) => a - b);
  // The upper quartile, so that one spike does not count.
  const spread = sorted[Math.floor((sorted.length - 1) * 0.75)]! - sorted[0]!;
  return Math.min(LEAD_MARGIN_MAX_TICKS, LEAD_MARGIN_MIN_TICKS + Math.ceil((spread * TICKS_PER_MS) / 2));
}
