import { DEFAULT_INPUT_HOLD_TICKS } from '../session/inputHold';
import { step, TICK_RATE } from '../simulation/step';
import type { Direction, GameState, PlayerInput } from '../simulation/types';

/**
 * Draws the player's own fighter where the input already sent will put it,
 * instead of a round trip behind. The server stays the authority: only the
 * drawn position and facing differ, and only for the own fighter.
 *
 * The prediction is the simulation itself run on a copy holding that fighter
 * alone, so it moves by the same rules and cannot hit, damage or pick up.
 */
export type OwnPose = { readonly x: number; readonly y: number; readonly z: number; readonly facing: Direction };

/** Corrections smaller than this are eased; larger ones are a real move. */
const SNAP_PX = 48;
const EASE_MS = 80;
/** Smaller disagreements with the server are not worth counting. */
const NOTICEABLE_PX = 0.5;
/** With no newer snapshot for this long the link has stalled: draw what is known. */
const STALL_MS = 500;
const TICK_MS = 1000 / TICK_RATE;

/** False where another fighter decides the movement, or there is none. */
export function ownFighterPredictable(state: GameState, playerId: string): boolean {
  const fighter = state.fighters.find(candidate => candidate.id === playerId);
  return state.phase === 'fighting' && !!fighter && !fighter.eliminated && fighter.koTimer === 0 &&
    !fighter.carriedBy && !fighter.thrownBy && !fighter.throwFrames && !fighter.grabFrames &&
    !state.fighters.some(other => other.id !== playerId &&
      ((!!other.grabFrames && other.grabTarget === playerId) || (!!other.throwFrames && other.throwTarget === playerId)));
}

/** Poses from the base tick (index 0) to `toTick`; `inputFor(t)` drives the step out of tick `t`. */
export function predictOwnPath(
  base: GameState,
  playerId: string,
  inputFor: (tick: number) => PlayerInput | undefined,
  toTick: number,
): OwnPose[] {
  const { wave: _wave, mode: _mode, ...rest } = base;
  let state: GameState = {
    ...rest,
    fighters: base.fighters.filter(fighter => fighter.id === playerId),
    objects: base.objects?.filter(object => object.state === 'held' && object.holder === playerId),
    events: [],
    itemsOff: true,
    hazards: false,
    remainingTicks: Number.MAX_SAFE_INTEGER,
  };
  const pose = (): OwnPose => {
    const { x, y, z, facing } = state.fighters[0]!;
    return { x, y, z, facing };
  };
  const path = [pose()];
  while (state.tick < toTick) {
    const input = inputFor(state.tick);
    state = step(state, input ? [input] : []);
    path.push(pose());
  }
  return path;
}

export class OwnFighterPrediction {
  /** `onCorrection` hears of every visible disagreement, for diagnostics only. */
  constructor(private readonly onCorrection?: (px: number, snapped: boolean) => void) {}

  private readonly sent = new Map<number, { input: PlayerInput; at: number }>();
  private error = { x: 0, y: 0, z: 0 };
  private newest = { tick: -1, at: 0 };
  private previous: { target: OwnPose; tick: number; baseTick: number; predicted: boolean; at: number } | null = null;

  reset(): void {
    this.sent.clear();
    this.newest = { tick: -1, at: 0 };
    this.error = { x: 0, y: 0, z: 0 };
    this.previous = null;
  }

  record(tick: number, input: PlayerInput, at: number): void {
    this.sent.set(tick, { input: { ...input }, at });
    for (const old of this.sent.keys()) {
      if (old >= tick - 2 * TICK_RATE) break;
      this.sent.delete(old);
    }
  }

  /** The frame sent for `tick`, or what the server would repeat in its place. */
  private inputFor(tick: number): PlayerInput | undefined {
    for (let back = 0; back <= DEFAULT_INPUT_HOLD_TICKS; back += 1) {
      const frame = this.sent.get(tick - back);
      if (frame) return frame.input;
    }
    return undefined;
  }

  /**
   * `render` with the own fighter moved to the predicted pose. `base` is the
   * latest snapshot as received and `nextTick` the first tick not yet sent.
   */
  apply(render: GameState, base: GameState, playerId: string, nextTick: number, now: number): GameState {
    const shown = render.fighters.find(fighter => fighter.id === playerId);
    if (!shown || base.phase !== 'fighting') {
      this.previous = null;
      this.error = { x: 0, y: 0, z: 0 };
      return render;
    }
    if (base.tick !== this.newest.tick) this.newest = { tick: base.tick, at: now };
    const predicted = now - this.newest.at <= STALL_MS &&
      ownFighterPredictable(base, playerId) && nextTick > base.tick;
    let target: OwnPose = shown;
    let path: OwnPose[] = [];
    if (predicted) {
      path = predictOwnPath(base, playerId, tick => this.inputFor(tick), nextTick);
      // Between the last two ticks, so motion does not step with the send timer.
      const sentAt = this.sent.get(nextTick - 1)?.at ?? now;
      const fraction = Math.max(0, Math.min(1, (now - sentAt) / TICK_MS));
      const from = path[path.length - 2]!;
      const to = path[path.length - 1]!;
      target = {
        x: from.x + (to.x - from.x) * fraction,
        y: from.y + (to.y - from.y) * fraction,
        z: from.z + (to.z - from.z) * fraction,
        facing: to.facing,
      };
    }

    const previous = this.previous;
    if (previous) {
      const ease = Math.exp(-Math.max(0, now - previous.at) / EASE_MS);
      this.error = { x: this.error.x * ease, y: this.error.y * ease, z: this.error.z * ease };
      // What changed for a reason other than time passing is eased in: a new
      // snapshot that disagrees, or switching between prediction and authority.
      let corrected: OwnPose | undefined;
      if (predicted !== previous.predicted) corrected = target;
      else if (predicted && base.tick !== previous.baseTick) corrected = path[previous.tick - base.tick];
      if (corrected) {
        // Compared at the same tick under the old and the new snapshot.
        const before = previous.target;
        this.error.x += before.x - corrected.x;
        this.error.y += before.y - corrected.y;
        this.error.z += before.z - corrected.z;
        const px = Math.hypot(before.x - corrected.x, before.y - corrected.y, before.z - corrected.z);
        const snapped = Math.hypot(this.error.x, this.error.y, this.error.z) > SNAP_PX;
        if (snapped) this.error = { x: 0, y: 0, z: 0 };
        if (px >= NOTICEABLE_PX) this.onCorrection?.(px, snapped);
      }
    }
    this.previous = {
      target: predicted ? path[path.length - 1]! : target,
      tick: nextTick,
      baseTick: base.tick,
      predicted,
      at: now,
    };

    const x = target.x + this.error.x;
    const y = target.y + this.error.y;
    const z = Math.max(0, target.z + this.error.z);
    return {
      ...render,
      fighters: render.fighters.map(fighter => fighter.id === playerId
        ? { ...fighter, x, y, z, facing: target.facing }
        : fighter),
      ...(render.objects ? {
        objects: render.objects.map(object => object.state === 'held' && object.holder === playerId
          ? { ...object, x, y }
          : object),
      } : {}),
    };
  }
}
