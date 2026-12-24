/**
 * Where a bot walks: straight in, in at an angle, around the opponent or away,
 * plus stepping out of crowds, threats and dangerous ground.
 */
import type { Fighter, GameState } from '../simulation/types';
import { BOT_TUNING, type BotProfile } from './botProfiles';
import { noise, windowAt, type BotDanger } from './botSense';

export type Direction = -1 | 0 | 1;
export type Steer = { moveX: Direction; moveY: Direction };
export type BotTactic = 'press' | 'flank' | 'circle' | 'space';

const sign = (value: number, tolerance = 0): Direction => value > tolerance ? 1 : value < -tolerance ? -1 : 0;

export const clampDepth = (y: number): number =>
  Math.max(BOT_TUNING.arenaMinY, Math.min(BOT_TUNING.arenaMaxY, y));

/** The side of `y` (up or down) with room for `offset`, seeded when both have it. */
function depthSideFor(y: number, offset: number, draw: number): -1 | 1 {
  const side = draw < 0.5 ? -1 : 1;
  const point = y + side * offset;
  return point < BOT_TUNING.arenaMinY || point > BOT_TUNING.arenaMaxY ? (side === 1 ? -1 : 1) : side;
}

export function botTactic(seed: number, playerId: string, tick: number, profile: BotProfile): BotTactic {
  const window = windowAt(seed, playerId, tick, BOT_TUNING.tacticPeriod, 12);
  let draw = noise(seed, playerId, window, 12);
  for (const tactic of ['press', 'flank', 'circle'] as const) {
    draw -= profile.tactics[tactic];
    if (draw < 0) return tactic;
  }
  return 'space';
}

/**
 * One step of footwork toward the target. `stance` is how close a bot walking
 * straight in wants to be.
 */
export function footwork(
  self: Fighter, target: Fighter, seed: number, tick: number, tactic: BotTactic, stance: number,
  others: readonly Fighter[] = [],
): Steer {
  const dx = target.x - self.x;
  const distance = Math.abs(dx);
  const toward = sign(dx);
  const inFront = dx * self.facing > 0;
  const window = windowAt(seed, self.id, tick, BOT_TUNING.tacticPeriod, 12);
  const depthSide = depthSideFor(target.y, BOT_TUNING.ringDepth, noise(seed, self.id, window, 13));
  const depthTo = (y: number): Direction => sign(clampDepth(y) - self.y, BOT_TUNING.depthTolerance);

  /** Turn to the target without walking past the stance. */
  const closeIn = (): Direction => {
    if (distance > stance || (!inFront && distance > BOT_TUNING.turnDistance)) return toward;
    if (inFront) return 0;
    // On top of each other: make room first, then turn. Turning at once would
    // step past the target and shake.
    return toward ? toward === 1 ? -1 : 1 : noise(seed, self.id, window, 3) < 0.5 ? -1 : 1;
  };
  /** Over to the given side of the target, sidestepping first. */
  const goAround = (side: -1 | 1): Steer => {
    const y = target.y + depthSide * BOT_TUNING.ringDepth;
    const clear = Math.abs(clampDepth(y) - self.y) <= BOT_TUNING.ringDepth / 2 || distance > BOT_TUNING.ringRadius;
    return { moveX: clear ? side : 0, moveY: depthTo(y) };
  };

  let plan = tactic;
  // Far away everything is an approach, straight or at an angle. In the air the
  // bot steers at its target so the kick can land.
  if (self.z > 0) plan = 'press';
  else if (distance > BOT_TUNING.engageDistance && plan !== 'press') plan = 'flank';

  if (plan === 'press') return { moveX: closeIn(), moveY: depthTo(target.y) };
  if (plan === 'flank') {
    const offset = distance > BOT_TUNING.flankCloseDistance ? depthSide * BOT_TUNING.flankDepth : 0;
    return { moveX: closeIn(), moveY: depthTo(target.y + offset) };
  }

  const side = sign(-dx) || depthSide;
  if (plan === 'circle') {
    let goal: -1 | 1 = noise(seed, self.id, window, 14) < 0.5 ? -1 : 1;
    const spot = target.x + goal * BOT_TUNING.ringRadius;
    if (spot < BOT_TUNING.arenaMinX || spot > BOT_TUNING.arenaMaxX) goal = goal === 1 ? -1 : 1;
    if (side !== goal) return goAround(goal);
    let moveX: Direction = 0;
    if (distance > BOT_TUNING.ringRadius + BOT_TUNING.ringReachSlack) moveX = toward;
    else if (distance < BOT_TUNING.ringRadius - BOT_TUNING.ringSlack) moveX = goal;
    else if (!inFront && distance > BOT_TUNING.ringRadius - BOT_TUNING.ringSlack + BOT_TUNING.turnMargin) moveX = toward;
    return { moveX, moveY: depthTo(target.y) };
  }

  const room = side === 1 ? BOT_TUNING.arenaMaxX - self.x : self.x - BOT_TUNING.arenaMinX;
  if (distance < BOT_TUNING.keepDistance && room < BOT_TUNING.wallRoom) return goAround(side === 1 ? -1 : 1);
  // Backing off from one opponent into another would only swap targets and
  // shake; between two the bot weaves in depth instead.
  const boxedIn = others.some(other => other.id !== target.id && (other.x - self.x) * side > 0
    && Math.abs(other.x - self.x) < BOT_TUNING.keepDistance && Math.abs(other.y - self.y) < BOT_TUNING.flankDepth);
  let moveX: Direction = 0;
  // Twice the room before stepping back, so this cannot flip with going around.
  if (distance < BOT_TUNING.keepDistance) moveX = boxedIn || room < 2 * BOT_TUNING.wallRoom ? 0 : side;
  else if (distance > BOT_TUNING.keepDistance + BOT_TUNING.keepSlack && !inFront) moveX = toward;
  const weave = windowAt(seed, self.id, tick, BOT_TUNING.weavePeriod, 16) % 2 ? 1 : -1;
  return { moveX, moveY: depthTo(target.y + weave * BOT_TUNING.flankDepth) };
}

/** Walk to a point, turning toward it if it is behind. */
export function walkTo(self: Fighter, point: { x: number; y: number }): Steer {
  const dx = point.x - self.x;
  return {
    // Items are picked up well before this; turning to one underfoot would shake.
    moveX: sign(dx, BOT_TUNING.turnMargin),
    moveY: sign(point.y - self.y, BOT_TUNING.minHorizontalDistance),
  };
}

/** A seeded roaming point, for when there is nobody standing to fight. */
export function wander(self: Fighter, seed: number, tick: number): Steer {
  const window = windowAt(seed, self.id, tick, BOT_TUNING.wanderPeriod, 17);
  const span = (from: number, to: number, salt: number): number => from + noise(seed, self.id, window, salt) * (to - from);
  const x = span(BOT_TUNING.arenaMinX + 24, BOT_TUNING.arenaMaxX - 24, 18);
  const y = span(BOT_TUNING.arenaMinY, BOT_TUNING.arenaMaxY, 19);
  return { moveX: sign(x - self.x, 4), moveY: sign(y - self.y, 4) };
}

/** Which way in depth to leave two or more others standing on top of the bot. */
export function crowdEscape(state: GameState, self: Fighter, seed: number, tick: number): Direction {
  let count = 0;
  let depth = 0;
  for (const other of state.fighters) {
    if (other.id === self.id || other.eliminated || other.koTimer > 0 || other.downTicks) continue;
    if (Math.abs(other.x - self.x) > BOT_TUNING.crowdX || Math.abs(other.y - self.y) > BOT_TUNING.crowdY) continue;
    count++;
    depth += other.y;
  }
  if (count < 2) return 0;
  const away = sign(self.y - depth / count, 1)
    || (noise(seed, self.id, windowAt(seed, self.id, tick, BOT_TUNING.tacticPeriod, 12), 22) < 0.5 ? -1 : 1);
  return depthSideFor(self.y, BOT_TUNING.ringDepth, away < 0 ? 0 : 1);
}

/** Keeps the step off dangerous ground, and leaves it if already there. */
export function avoidDanger(self: Fighter, steer: Steer, danger: BotDanger): Steer {
  let { moveX, moveY } = steer;
  const { band, zone } = danger;
  if (band) {
    const low = band.minY - BOT_TUNING.hazardMargin;
    const high = band.maxY + BOT_TUNING.hazardMargin;
    if (self.y >= low && self.y <= high) {
      // Out by the nearer edge that the arena has room beyond.
      const down = high < BOT_TUNING.arenaMaxY && (low <= BOT_TUNING.arenaMinY || high - self.y <= self.y - low);
      moveY = down ? 1 : -1;
    } else if ((self.y > high && moveY < 0 && self.y - high <= 2) || (self.y < low && moveY > 0 && low - self.y <= 2)) {
      moveY = 0;
    }
  }
  if (zone) {
    const low = zone.minX + BOT_TUNING.zoneMargin;
    const high = zone.maxX - BOT_TUNING.zoneMargin;
    if (self.x < low) moveX = 1;
    else if (self.x > high) moveX = -1;
    else if ((moveX < 0 && self.x - low <= 2) || (moveX > 0 && high - self.x <= 2)) moveX = 0;
  }
  return { moveX, moveY };
}
