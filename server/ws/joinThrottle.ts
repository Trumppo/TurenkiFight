/**
 * Slows room-code guessing. Behind a forward every peer has the same address
 * (`tailscale serve --tcp` connects from loopback), so sources cannot be told
 * apart and nothing is blocked by source. Instead, after a few wrong codes every
 * join, right or wrong, waits its turn before the code is looked at. Waiting
 * therefore tells a guesser nothing, and a player with the right code still gets
 * in, a few seconds late.
 *
 * The limit of this: while someone keeps the whole queue full, a further join is
 * turned away unread and has to be tried again.
 */
export type JoinThrottlePolicy = {
  /** Wrong codes inside the window before joins are paced. */
  readonly freeFailures: number;
  readonly windowMs: number;
  /** Time between two paced code checks. */
  readonly intervalMs: number;
  /** Joins that may wait at once; the longest wait is this times the interval. */
  readonly maxWaiting: number;
};

/** The longest wait (4 s) stays well inside the browser's 10 s connect timeout. */
export const JOIN_THROTTLE_POLICY: JoinThrottlePolicy = {
  freeFailures: 5,
  windowMs: 60_000,
  intervalMs: 1000,
  maxWaiting: 4,
};

export class JoinThrottle {
  /** Times of the latest wrong codes, at most `freeFailures` of them. */
  private readonly failures: number[] = [];
  private waiting = 0;
  private lastSlot = 0;

  constructor(private readonly policy: JoinThrottlePolicy = JOIN_THROTTLE_POLICY) {}

  noteFailure(now: number): void {
    this.failures.push(now);
    if (this.failures.length > this.policy.freeFailures) this.failures.shift();
  }

  /**
   * Milliseconds to wait before checking a join: `0` for at once, or `null`
   * when too many already wait. Call `release` after a wait above zero.
   */
  admit(now: number): number | null {
    const oldest = this.failures[0];
    if (this.failures.length < this.policy.freeFailures || oldest === undefined ||
        now - oldest >= this.policy.windowMs) return 0;
    if (this.waiting >= this.policy.maxWaiting) return null;
    this.waiting += 1;
    this.lastSlot = Math.max(now, this.lastSlot) + this.policy.intervalMs;
    return this.lastSlot - now;
  }

  release(): void {
    this.waiting -= 1;
  }
}
