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
/** Snapshots whose timing still counts towards the next tick. */
const WINDOW_MS = 500;
/** Intervals the server's own pace is read from. */
const PACE_SAMPLES = 20;
/** A snapshot this far behind the older ones means ticks were lost, not jitter. */
const RESET_TICKS = 4;
/** Without fresh snapshots the estimate stops instead of running away. */
const MAX_EXTRAPOLATE_MS = 150;
const FULL_SPEED_MS = 1000 / TICK_RATE;
const TICKS_PER_MS = TICK_RATE / 1000;

/**
 * The server's next tick as last heard. A loaded host ticks slower than 60 Hz,
 * so the pace is read from the snapshots rather than assumed: input sent for a
 * tick too far ahead is refused.
 */
export class ServerClockEstimate {
  private samples: { tick: number; at: number }[] = [];
  private paces: number[] = [];
  private msPerTick = FULL_SPEED_MS;

  reset(): void {
    this.samples = [];
    this.paces = [];
    this.msPerTick = FULL_SPEED_MS;
  }

  observe(tick: number, at: number): void {
    const last = this.samples[this.samples.length - 1];
    if (last && tick > last.tick) {
      this.paces.push((at - last.at) / (tick - last.tick));
      if (this.paces.length > PACE_SAMPLES) this.paces.shift();
    }
    // The median, so that one late or bunched snapshot does not count.
    if (this.paces.length >= 3) {
      const sorted = [...this.paces].sort((a, b) => a - b);
      this.msPerTick = Math.max(FULL_SPEED_MS, sorted[Math.floor(sorted.length / 2)]!);
    }
    this.samples = this.samples.filter(sample => at - sample.at <= WINDOW_MS &&
      sample.tick + this.ticksIn(at - sample.at) - tick <= RESET_TICKS);
    this.samples.push({ tick, at });
  }

  /** How many ticks the server gets through in `ms`. */
  ticksIn(ms: number): number {
    return ms / this.msPerTick;
  }

  /** From the least delayed recent snapshot. */
  tickAt(now: number): number | null {
    const last = this.samples[this.samples.length - 1];
    if (!last) return null;
    const until = Math.min(now, last.at + MAX_EXTRAPOLATE_MS);
    return Math.max(...this.samples.map(sample => sample.tick + this.ticksIn(until - sample.at)));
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
