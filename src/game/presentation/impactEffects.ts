/**
 * How heavy an impact looks and feels (`docs/IMPACT_EFFECTS.md`). Every value is
 * presentation data: nothing here reaches the simulation or the wire.
 */
import type { Fighter, Move } from '../simulation/types';
import type { EffectsLevel } from './effectsSettings';

export type HitStrength = 'light' | 'medium' | 'heavy' | 'ko';
/** The boss either lands the blow or takes it on its armour. */
export type BossRole = 'deals' | 'takes';
export interface Impact { strength: HitStrength; boss?: BossRole }

export interface BurstStyle {
  lifeMs: number;
  shards: number;
  /** How far the shards fly, in logical pixels. */
  reach: number;
  /** Shard edge at the moment of impact. */
  size: number;
  ring: boolean;
  color: number;
  core: number;
}

export interface ShakePlan { duration: number; intensity: number }
export type PunchReason = 'hit' | 'knockout' | 'slam' | 'entrance';
/** What one moment of the match asks of the screen: a shake and a flash. */
export interface Punch extends ShakePlan { reason: PunchReason; flash: number }

export const MAX_FLASH_ALPHA = 0.22;
/** At most two flashes a second, well under the three that can trigger seizures. */
export const FLASH_MIN_INTERVAL_MS = 500;
const FLASH_DURATION_MS = 120;

const BURSTS: Readonly<Record<HitStrength, BurstStyle>> = {
  light: { lifeMs: 120, shards: 4, reach: 9, size: 2, ring: false, color: 0xffe3a0, core: 0xffffff },
  medium: { lifeMs: 170, shards: 6, reach: 14, size: 3, ring: false, color: 0xffb347, core: 0xffffff },
  heavy: { lifeMs: 250, shards: 8, reach: 21, size: 3, ring: true, color: 0xff7a3d, core: 0xfff1b7 },
  ko: { lifeMs: 380, shards: 12, reach: 30, size: 4, ring: true, color: 0xffd35a, core: 0xffffff },
};
const BOSS_DEALS_COLOR = 0xd884ff;
const BOSS_ARMOUR_COLOR = 0xa9d6ff;
const BOSS_KNOCKOUT: BurstStyle = { lifeMs: 560, shards: 20, reach: 44, size: 5, ring: true, color: 0xa9d6ff, core: 0xffd35a };

const PUNCHES: Readonly<Record<HitStrength, Punch>> = {
  light: { reason: 'hit', duration: 32, intensity: 0.0015, flash: 0 },
  medium: { reason: 'hit', duration: 60, intensity: 0.0025, flash: 0 },
  heavy: { reason: 'hit', duration: 100, intensity: 0.0045, flash: 0.14 },
  ko: { reason: 'knockout', duration: 140, intensity: 0.007, flash: MAX_FLASH_ALPHA },
};
/** A thrown body hits the floor. */
export const SLAM_PUNCH: Punch = { reason: 'slam', duration: 110, intensity: 0.005, flash: 0 };
/** The boss walks into the fight. */
export const ENTRANCE_PUNCH: Punch = { reason: 'entrance', duration: 220, intensity: 0.006, flash: 0 };

/** A move unknown to the observer (a projectile seen only as damage) reads as medium. */
export function hitStrength(move?: Move): HitStrength {
  if (move === 'punch' || move === 'poke' || move === 'handbag' || move === 'whistle') return 'light';
  if (move === 'jumpkick' || move === 'sweep' || move === 'throw' || move === 'pounce' || move === 'quake' ||
      move === 'staff' || move === 'slide' || move === 'rush') return 'heavy';
  return 'medium';
}

/** For a health drop whose move the observer never saw. */
export const strengthFromDamage = (damage: number): HitStrength =>
  damage <= 10 ? 'light' : damage <= 16 ? 'medium' : 'heavy';

export function bossRole(attacker?: Pick<Fighter, 'enemy'>, target?: Pick<Fighter, 'enemy'>): BossRole | undefined {
  if (target?.enemy === 'boss') return 'takes';
  return attacker?.enemy === 'boss' ? 'deals' : undefined;
}

export function burstStyle({ strength, boss }: Impact): BurstStyle {
  const base = BURSTS[strength];
  if (boss === 'takes') return strength === 'ko' ? BOSS_KNOCKOUT : { ...base, color: BOSS_ARMOUR_COLOR };
  if (boss === 'deals') {
    return { ...base, color: BOSS_DEALS_COLOR, shards: base.shards + 2, reach: base.reach + 5, size: base.size + 1, ring: true };
  }
  return base;
}

export function punchFor({ strength, boss }: Impact): Punch {
  const base = PUNCHES[strength];
  if (boss === 'takes' && strength === 'ko') return { ...base, duration: 260, intensity: 0.01 };
  if (boss === 'deals') {
    return {
      ...base, duration: Math.round(base.duration * 1.3), intensity: base.intensity * 1.3,
      flash: strength === 'light' ? 0 : Math.max(base.flash, 0.12),
    };
  }
  return base;
}

export const strongerPunch = (a: Punch | null, b: Punch): Punch => !a || b.intensity > a.intensity ? b : a;

/**
 * The mark of a successful guard: a small cold-blue shield, unlike any hit
 * burst, in front of the fighter who blocked. It asks for no shake and no flash.
 */
export const BLOCK_MARK = {
  lifeMs: 280,
  /** Widths of the shield's pixel rows, top down. */
  rows: [11, 11, 11, 11, 9, 9, 7, 5, 3, 1],
  color: 0x5cb8ff,
  core: 0xffffff,
  /** How far the moving mark drifts up. */
  rise: 3,
  /** From the fighter's feet to the top of the shield, and forward from the body. */
  height: 34,
  forward: 13,
} as const;

/** Reduced motion and the `off` level keep only still hit markers. */
export const staticEffects = (level: EffectsLevel, reducedMotion: boolean): boolean => reducedMotion || level === 'off';

export function shakeFor(punch: ShakePlan, level: EffectsLevel, reducedMotion: boolean): ShakePlan | null {
  if (staticEffects(level, reducedMotion)) return null;
  return { duration: punch.duration, intensity: punch.intensity * (level === 'light' ? 0.5 : 1) };
}

export const flashFor = (alpha: number, level: EffectsLevel, reducedMotion: boolean): number =>
  level === 'full' && !reducedMotion ? alpha : 0;

interface ShakingCamera {
  shakeEffect: { isRunning: boolean; intensity: { x: number } };
  shake(duration: number, intensity: number, force: boolean): unknown;
}

/** A weaker shake never cuts a stronger one short. Returns whether it shook. */
export function applyShake(camera: ShakingCamera, plan: ShakePlan): boolean {
  if (camera.shakeEffect.isRunning && camera.shakeEffect.intensity.x > plan.intensity) return false;
  camera.shake(plan.duration, plan.intensity, true);
  return true;
}

/** One fading overlay at a time: it never pulses and cannot strobe. */
export class ImpactFlash {
  private peak = 0;
  private sinceMs = Number.POSITIVE_INFINITY;

  trigger(alpha: number): boolean {
    if (alpha <= 0) return false;
    const next = Math.min(alpha, MAX_FLASH_ALPHA);
    // Impacts of the same moment share the brightest one.
    if (this.sinceMs === 0) { this.peak = Math.max(this.peak, next); return true; }
    if (this.sinceMs < FLASH_MIN_INTERVAL_MS) return false;
    this.peak = next;
    this.sinceMs = 0;
    return true;
  }

  advance(deltaMs: number): void { this.sinceMs += Math.max(0, deltaMs); }

  alpha(): number { return this.peak * Math.max(0, 1 - this.sinceMs / FLASH_DURATION_MS); }

  reset(): void { this.peak = 0; this.sinceMs = Number.POSITIVE_INFINITY; }
}
