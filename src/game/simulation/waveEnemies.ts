/**
 * Enemy types of wave mode (stage N7, `docs/WAVE_ENEMIES.md`). Headless and
 * deterministic; every value is data. Which types a wave fields, and how a
 * short match scales them, is in `WAVE_RULES` (`modes.ts`).
 *
 * An enemy without a type is a `grunt`: the ordinary fighter of its slot, with
 * nothing added to its state.
 */
import type { ArchetypeStats } from './archetypes';
import { WAVE_RULES } from './modes';
import type { Fighter, GameState, WaveRules } from './types';

export type EnemyStats = ArchetypeStats & {
  /** Name shown to players. */
  readonly name: string;
  /** Health at the start of its wave, against one player. */
  readonly health: number;
  /** Added to `health` for every player beyond the first. */
  readonly healthPerExtraPlayer: number;
  /** Never knocked down, grabbed or lifted. */
  readonly armoured: boolean;
  /** False leaves every item on the floor. */
  readonly usesItems: boolean;
};

export const ENEMY_KINDS = {
  /** Quick and frail. */
  runner: {
    name: 'RUNNER', health: 60, healthPerExtraPlayer: 0, speedPct: 120, damagePct: 80, knockbackPct: 130, reachPx: 0,
    armoured: false, usesItems: true,
  },
  /** Slow, hard to push and hits harder. */
  bruiser: {
    name: 'BRUISER', health: 110, healthPerExtraPlayer: 0, speedPct: 84, damagePct: 110, knockbackPct: 60, reachPx: 2,
    armoured: false, usesItems: true,
  },
  /** The last wave's foreman: it only gives ground, and only a little. */
  boss: {
    name: 'THE FOREMAN', health: 150, healthPerExtraPlayer: 60, speedPct: 82, damagePct: 120, knockbackPct: 35, reachPx: 6,
    armoured: true, usesItems: false,
  },
} as const satisfies Record<string, EnemyStats>;

export type EnemyKind = keyof typeof ENEMY_KINDS;
/** What a wave lineup may name. */
export type WaveEnemy = EnemyKind | 'grunt';

export const isEnemyKind = (value: unknown): value is EnemyKind =>
  typeof value === 'string' && Object.prototype.hasOwnProperty.call(ENEMY_KINDS, value);

export const enemyStats = (fighter: Pick<Fighter, 'enemy'>): EnemyStats | undefined =>
  fighter.enemy ? ENEMY_KINDS[fighter.enemy] : undefined;
export const isArmoured = (fighter: Pick<Fighter, 'enemy'>): boolean => enemyStats(fighter)?.armoured ?? false;
export const usesItems = (fighter: Pick<Fighter, 'enemy'>): boolean => enemyStats(fighter)?.usesItems ?? true;

/** Health of an enemy of this type in a match with this many players. */
export function enemyMaxHealth(kind: WaveEnemy, players: number, short = false): number {
  const full = kind === 'grunt' ? 100
    : ENEMY_KINDS[kind].health + ENEMY_KINDS[kind].healthPerExtraPlayer * Math.max(0, players - 1);
  return short ? Math.round(full * WAVE_RULES.shortMatch.healthPct / 100) : full;
}

/** The enemies of wave `index` (0-based) with this many enemy slots, in slot order. */
export function waveLineup(rules: WaveRules, index: number, slots: number, short = false): readonly WaveEnemy[] {
  const plan = short ? rules.shortMatch.plan : rules.plan;
  return plan[Math.min(index, plan.length - 1)]!.slice(0, slots);
}

/** The boss while it is in the fight. */
export const bossFighter = (state: Pick<GameState, 'fighters'>): Fighter | undefined =>
  state.fighters.find(fighter => fighter.enemy === 'boss' && !fighter.eliminated);
