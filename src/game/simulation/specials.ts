/**
 * Costume special moves (owner decision 2026-12-26, `docs/SPECIAL_MOVES.md`).
 * Headless and deterministic; every value is data.
 *
 * Kick and jump together start the fighter's own move. It is rooted (input does
 * not move or turn the fighter), is cancelled by any hit, and recharges for
 * `SPECIAL_COOLDOWN_TICKS` from the moment it starts, hit or miss. Guard,
 * knockdown protection, teams and boss armour apply as to every other attack.
 */
import { THROW_CHORD_TICKS } from './bodyThrow';
import type { Fighter, Move, SpecialMove } from './types';

export type SpecialRule = {
  /** Name shown to players. */
  readonly name: string;
  readonly startup: number;
  readonly active: number;
  readonly recovery: number;
  readonly damage: number;
  readonly points: number;
  /** Hit area: px in front and behind the fighter, in depth and in height. */
  readonly reach: number;
  readonly behind: number;
  readonly depth: number;
  readonly height: number;
  /** Knockback px. A move that reaches behind pushes away from the fighter. */
  readonly push: number;
  readonly knockdown: boolean;
  /** Forward px per tick while active. */
  readonly travel: number;
  /** Vertical speed of a leap at the end of the wind-up; it hits only once it stops rising. */
  readonly leap: number;
  /** Ticks between repeated hits on the same target; 0 hits once. */
  readonly rehit: number;
  /** Ticks a hit target can do nothing; 0 for none. */
  readonly daze: number;
};

export const SPECIAL_COOLDOWN_TICKS = 480;
/** How long the second of kick/jump may follow the first. */
export const SPECIAL_CHORD_TICKS = THROW_CHORD_TICKS;
export const WHISTLE_DAZE_TICKS = 36;
/** After a daze ends, this long a new one has no effect. */
export const DAZE_IMMUNITY_TICKS = 180;

const rule = (values: Partial<SpecialRule> & Pick<SpecialRule,
  'name' | 'startup' | 'active' | 'recovery' | 'damage' | 'reach' | 'depth' | 'height'>): SpecialRule =>
  ({ points: values.damage * 10, behind: 0, push: 6, knockdown: false, travel: 0, leap: 0, rehit: 0, daze: 0, ...values });

export const SPECIALS: Readonly<Record<SpecialMove, SpecialRule>> = {
  spin: rule({
    name: 'Takinpyörähdys', startup: 8, active: 8, recovery: 18, damage: 12, reach: 40, behind: 40, depth: 20, height: 24,
    push: 14,
  }),
  pounce: rule({
    name: 'Pomppupotku', startup: 8, active: 30, recovery: 14, damage: 18, reach: 30, behind: 4, depth: 18, height: 34,
    knockdown: true, travel: 3, leap: 5.2,
  }),
  quake: rule({
    name: 'Maanjäristys', startup: 16, active: 3, recovery: 24, damage: 14, reach: 52, behind: 52, depth: 30, height: 6,
    push: 4, knockdown: true,
  }),
  staff: rule({
    name: 'Kepinheilautus', startup: 14, active: 6, recovery: 22, damage: 14, reach: 64, behind: 8, depth: 24, height: 24,
    push: 44,
  }),
  whistle: rule({
    name: 'Pillin vihellys', startup: 20, active: 3, recovery: 16, damage: 6, reach: 56, behind: 56, depth: 34, height: 60,
    push: 0, daze: WHISTLE_DAZE_TICKS,
  }),
  handbag: rule({
    name: 'Käsilaukkumylly', startup: 8, active: 30, recovery: 20, damage: 6, reach: 30, behind: 18, depth: 18, height: 24,
    push: 4, rehit: 10, travel: 1.8,
  }),
  slide: rule({
    name: 'Liukutaklaus', startup: 8, active: 18, recovery: 24, damage: 10, reach: 26, depth: 14, height: 8,
    knockdown: true, travel: 4,
  }),
  rush: rule({
    name: 'Ajopuskuri', startup: 14, active: 30, recovery: 24, damage: 16, reach: 24, depth: 16, height: 24,
    push: 30, travel: 4.2,
  }),
};

export const SPECIAL_MOVES = Object.keys(SPECIALS) as SpecialMove[];

export const isSpecialMove = (move: unknown): move is SpecialMove =>
  typeof move === 'string' && Object.prototype.hasOwnProperty.call(SPECIALS, move);

/** The hit data of a special move, or undefined for any other move. */
export const specialOf = (move: Move | null): SpecialRule | undefined =>
  isSpecialMove(move) ? SPECIALS[move] : undefined;

/** One value per special move, for the tables the other moves are listed in. */
export const perSpecial = <T>(value: (rule: SpecialRule) => T): Record<SpecialMove, T> =>
  Object.fromEntries(SPECIAL_MOVES.map(move => [move, value(SPECIALS[move])])) as Record<SpecialMove, T>;

export const isSpecialReady = (fighter: Pick<Fighter, 'special' | 'specialCooldown'>): boolean =>
  fighter.special !== undefined && !fighter.specialCooldown;

export const isDazed = (fighter: Pick<Fighter, 'dazeFrames'>): boolean =>
  (fighter.dazeFrames ?? 0) > DAZE_IMMUNITY_TICKS;

/** Ends a daze early (a knockdown); the immunity still runs. */
export function breakDaze(fighter: Fighter): void {
  if (isDazed(fighter)) fighter.dazeFrames = DAZE_IMMUNITY_TICKS;
}

/** How far ahead of the fighter the move can reach over its whole course. */
export const specialRange = (move: SpecialMove): number => {
  const { reach, travel, active } = SPECIALS[move];
  return reach + travel * active;
};
