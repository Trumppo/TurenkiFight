/**
 * What a bot knows: seeded variation, who it is, whom it goes for and where it
 * must not stand. Everything is a pure function of the state and the seed, so a
 * restored snapshot continues exactly like the original match.
 */
import { activeHazard, hazardPhaseAt, hazardWarningStart, type HazardBand } from '../simulation/arenas';
import { matchTick } from '../simulation/matchTick';
import { modeRules } from '../simulation/modes';
import { zoneRangeAt, type ZoneRange } from '../simulation/zone';
import type { Fighter, GameState } from '../simulation/types';
import type { EnemyKind } from '../simulation/waveEnemies';
import { BOT_DIFFICULTY_PROFILES, BOT_PERSONALITIES, BOT_TUNING, type BotPersonality, type BotProfile } from './botProfiles';

/**
 * Mixes seed, player id, a tick or window number and a salt into [0, 1).
 * FNV-1a style mixing is enough here: this is variety, not security.
 */
export function noise(seed: number, playerId: string, tick: number, salt: number): number {
  let hash = (0x811c9dc5 ^ (seed >>> 0)) >>> 0;
  for (let index = 0; index < playerId.length; index++) {
    hash = Math.imul(hash ^ playerId.charCodeAt(index), 0x01000193) >>> 0;
  }
  hash = Math.imul(hash ^ (tick >>> 0), 0x01000193) >>> 0;
  hash = Math.imul(hash ^ (salt >>> 0), 0x01000193) >>> 0;
  hash ^= hash >>> 15;
  hash = Math.imul(hash, 0x2c1b3c6d) >>> 0;
  hash ^= hash >>> 12;
  return (hash >>> 0) / 4294967296;
}

/** Number of the decision window at `tick`; the phase differs from bot to bot. */
export function windowAt(seed: number, playerId: string, tick: number, period: number, salt: number): number {
  return Math.floor((tick + Math.floor(noise(seed, playerId, 0, salt) * period)) / period);
}

/** A wave enemy type behaves like itself, whatever slot it has. */
const ENEMY_PERSONALITIES: Readonly<Record<EnemyKind, BotPersonality>> = {
  runner: 'jumper', bruiser: 'brawler', boss: 'brawler',
};

/**
 * Personalities follow the roster order from a seeded start, so any five
 * neighbouring slots are all different and a rematch deals them out anew.
 */
export function botPersonality(state: GameState, playerId: string, seed: number): BotPersonality {
  const slot = Math.max(0, state.fighters.findIndex(fighter => fighter.id === playerId));
  const kind = state.fighters[slot]?.enemy;
  if (kind) return ENEMY_PERSONALITIES[kind];
  const start = Math.floor(noise(seed, '', 0, 20) * BOT_PERSONALITIES.length);
  return BOT_PERSONALITIES[(slot + start) % BOT_PERSONALITIES.length]!;
}

export const botProfile = (state: GameState, playerId: string, seed: number): BotProfile =>
  BOT_DIFFICULTY_PROFILES[state.botDifficulty ?? 'normal'][botPersonality(state, playerId, seed)];

export const manhattan = (a: { x: number; y: number }, b: { x: number; y: number }): number =>
  Math.abs(a.x - b.x) + Math.abs(a.y - b.y);

/** A fighter is a valid bot target only while still in the match and upright. */
export function isTargetable(fighter: Fighter): boolean {
  return !fighter.eliminated && fighter.koTimer === 0 && !fighter.downTicks;
}

/** In team modes a teammate is never an opponent (ADR 0005). */
export const isOpponent = (self: Fighter, other: Fighter): boolean =>
  other.id !== self.id && (self.team === undefined || other.team !== self.team);

/**
 * The opponent to go for: near ones first, with a seeded bias that lasts a
 * while, so that a whole roster does not converge on one spot.
 */
export function chooseTarget(state: GameState, self: Fighter, seed: number): Fighter | undefined {
  const window = windowAt(seed, self.id, matchTick(state), BOT_TUNING.targetPeriod, 21);
  let best: Fighter | undefined;
  let bestScore = Number.POSITIVE_INFINITY;
  state.fighters.forEach((fighter, slot) => {
    if (!isOpponent(self, fighter) || !isTargetable(fighter)) return;
    const score = Math.hypot(fighter.x - self.x, fighter.y - self.y)
      + noise(seed, self.id, window, 100 + slot) * BOT_TUNING.targetSpread;
    if (score < bestScore || (score === bestScore && best !== undefined && fighter.id.localeCompare(best.id) < 0)) {
      best = fighter;
      bestScore = score;
    }
  });
  return best;
}

/** Ground a bot keeps off: an arena event's band and the outside of the zone. */
export type BotDanger = { readonly band?: HazardBand; readonly zone?: ZoneRange };

export function botDanger(state: GameState, profile: BotProfile): BotDanger {
  const now = matchTick(state);
  const hazard = activeHazard(state);
  let band: HazardBand | undefined;
  if (hazard) {
    const phase = hazardPhaseAt(now, hazard);
    const noticed = phase === 'active'
      || (phase === 'warning' && (now % hazard.periodTicks) - hazardWarningStart(hazard) >= profile.reactionTicks);
    if (noticed) band = hazard.band;
  }
  const zone = modeRules(state.mode).shrinkingZone ? zoneRangeAt(now + BOT_TUNING.zoneLookaheadTicks) : undefined;
  return { ...(band ? { band } : {}), ...(zone ? { zone } : {}) };
}

/** True where standing still would cost health. */
export function isUnsafe(point: { x: number; y: number }, danger: BotDanger): boolean {
  const { band, zone } = danger;
  return (band !== undefined && point.y >= band.minY - BOT_TUNING.hazardMargin && point.y <= band.maxY + BOT_TUNING.hazardMargin)
    || (zone !== undefined && (point.x < zone.minX || point.x > zone.maxX));
}
