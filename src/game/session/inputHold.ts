import type { PlayerInput } from '../simulation/types';

/**
 * Tolerance for delayed input: a slot whose frame has not arrived for a tick
 * repeats its last one for a few ticks before going neutral. This is input
 * policy ahead of the simulation, which is unchanged. Repeating the held
 * buttons also keeps a gap from reading as a new press. Keys from a frame that
 * missed its tick are held the same way, so wrong client timing delays input
 * instead of discarding it.
 */
export const DEFAULT_INPUT_HOLD_TICKS = 6;
export const MAX_INPUT_HOLD_TICKS = 30;

export class InputHold {
  private readonly last = new Map<string, { input: PlayerInput; missed: number }>();

  /** Keys of a refused frame, newer than every accepted one. */
  private readonly offTick = new Map<string, PlayerInput>();

  constructor(private readonly ticks = 0) {
    if (!Number.isSafeInteger(ticks) || ticks < 0 || ticks > MAX_INPUT_HOLD_TICKS) {
      throw new Error('Invalid input hold');
    }
  }

  clear(): void {
    this.last.clear();
    this.offTick.clear();
  }

  /** A frame was accepted: it is newer than anything refused before it. */
  queued(playerId: string): void {
    this.offTick.delete(playerId);
  }

  /**
   * Keys that arrived off their tick: still what the player is holding. They
   * take over on the first tick no accepted frame covers.
   */
  note(input: PlayerInput): void {
    if (this.ticks > 0) this.offTick.set(input.playerId, input);
  }

  /** This tick's inputs, with gaps of the `present` slots filled. Call once per tick. */
  fill(inputs: readonly PlayerInput[], present: ReadonlySet<string>): PlayerInput[] {
    if (this.ticks === 0) return [...inputs];
    const filled = [...inputs];
    const arrived = new Set(inputs.map(input => input.playerId));
    for (const input of inputs) this.last.set(input.playerId, { input, missed: 0 });
    for (const [playerId, input] of this.offTick) {
      if (arrived.has(playerId)) continue;
      this.last.set(playerId, { input, missed: 0 });
      this.offTick.delete(playerId);
    }
    for (const [playerId, held] of this.last) {
      if (!present.has(playerId)) this.last.delete(playerId);
      else if (!arrived.has(playerId)) {
        if (++held.missed > this.ticks) this.last.delete(playerId);
        else filled.push(held.input);
      }
    }
    return filled;
  }
}
