/**
 * Fighter archetypes (stage N2, `docs/FIGHTER_ARCHETYPES.md`). Headless and
 * deterministic; every value is data and fixed for the whole match.
 *
 * The type belongs to the match configuration (`MatchSetup.archetypes`), not to
 * the player slot. Which costume has which type is session data
 * (`session/playerIdentity.ts`).
 */
import type { Fighter, Move } from './types';
import { enemyStats } from './waveEnemies';

export type ArchetypeStats = {
  /** Walking speed, percent of `FIGHTER_SPEED`. */
  readonly speedPct: number;
  /** Damage of the fighter's own strikes, percent, rounded to whole health points. */
  readonly damagePct: number;
  /** How far a hit pushes this fighter, percent: lower resists better. */
  readonly knockbackPct: number;
  /** Added to the forward reach of the fighter's own strikes, px. */
  readonly reachPx: number;
};

export const ARCHETYPES = {
  balanced: { speedPct: 100, damagePct: 100, knockbackPct: 100, reachPx: 0 },
  fast: { speedPct: 113, damagePct: 100, knockbackPct: 106, reachPx: 0 },
  heavy: { speedPct: 92, damagePct: 103, knockbackPct: 85, reachPx: 0 },
  reach: { speedPct: 96, damagePct: 95, knockbackPct: 100, reachPx: 4 },
} as const satisfies Record<string, ArchetypeStats>;

export type ArchetypeId = keyof typeof ARCHETYPES;
export const ARCHETYPE_IDS = Object.keys(ARCHETYPES) as ArchetypeId[];

export const isArchetypeId = (value: unknown): value is ArchetypeId =>
  typeof value === 'string' && (ARCHETYPE_IDS as string[]).includes(value);

/**
 * A fighter without a type is balanced, so older states keep their exact shape.
 * A wave enemy type replaces whatever the slot's costume would give.
 */
export const archetypeStats = (fighter: Pick<Fighter, 'archetype' | 'enemy'>): ArchetypeStats =>
  enemyStats(fighter) ?? ARCHETYPES[fighter.archetype ?? 'balanced'];

/** The fighter's own strikes; thrown items and fighter throws are the same for every type. */
export const isStrike = (move: Move): boolean =>
  move === 'punch' || move === 'kick' || move === 'jumpkick' || move === 'swing' || move === 'poke' || move === 'sweep';

/** Forward reach bonus of this move for this fighter, px. */
export const reachBonus = (fighter: Pick<Fighter, 'archetype' | 'enemy'>, move: Move): number =>
  isStrike(move) ? archetypeStats(fighter).reachPx : 0;
