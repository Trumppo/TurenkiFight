/**
 * ADR 0006: declarative arena gameplay rules.
 *
 * An arena contributes location behaviour, never combat or mode rules. The
 * whole rule set is one typed table loaded by a stable arena id, so the tick
 * loop reads data instead of branching on arena names. A hazard is a pure
 * function of the simulation tick: no randomness, no wall clock and no extra
 * state, exactly like the Deathmatch zone.
 *
 * Timing convention for one cycle of `periodTicks`:
 *
 *   [0, warningStart)          idle
 *   [warningStart, activeStart) warning (telegraph only, no damage)
 *   [activeStart, periodTicks)  active (damage on a fixed cadence)
 *
 * Both windows sit at the end of the cycle, so the collapse ends one cycle and
 * is followed by the calm part of the next. `warningTicks` is measured up to
 * the first active tick, which is what a player needs in order to leave the
 * band. Damage is applied on the first active tick and every
 * `damageEveryTicks` ticks after it, so an active window of `activeTicks`
 * carries exactly `ceil(activeTicks / damageEveryTicks)` damage instances
 * regardless of how the period divides.
 *
 * This module must stay presentation-free and deterministic.
 */
import type { ArenaId, ObjectKind } from './types';

/** Arena ids that carry gameplay rules. `station` is the default (absent id). */
export type ArenaRuleId = 'station' | ArenaId;

/** World-space danger band on the ground plane. Both bounds are inclusive. */
export type HazardBand = { readonly minY: number; readonly maxY: number };

export type ArenaHazard = {
  /** Cycle length in simulation ticks. */
  readonly periodTicks: number;
  /** Telegraph ticks before the first active tick. Never damages. */
  readonly warningTicks: number;
  /** Dangerous ticks; the warning ends on the first one. */
  readonly activeTicks: number;
  /** Ground-plane depth band; every fighter whose `y` is inside takes damage. */
  readonly band: HazardBand;
  /** HP removed per damage instance. */
  readonly damagePerTick: number;
  /** Fixed cadence between damage instances inside the active window. */
  readonly damageEveryTicks: number;
};

/** A place on the floor. */
export type ItemPlace = { readonly x: number; readonly y: number };
/** An item that lies on the stage when a match begins. */
export type StageItem = ItemPlace & { readonly kind: ObjectKind };

export type ArenaRules = {
  readonly id: ArenaRuleId;
  /** `null` means the arena has no hazard of its own. */
  readonly hazard: ArenaHazard | null;
  /** Item kinds spawned here, in order and cycled (see `OBJECT_SPAWN_TABLE`). */
  readonly items: readonly ObjectKind[];
  /** Where timed items appear, in order and cycled. */
  readonly spawnPoints: readonly ItemPlace[];
  /**
   * Items lying here from the start of every match. Keep them out of reach of
   * the fighter spawn positions, and fewer than the unbroken object cap.
   */
  readonly stageItems: readonly StageItem[];
};

/**
 * Closed union of arena rule ids, in the same order as the presentation arena
 * list (`station`, `mesku`, `kkauppa`, `tyovaentalo`, `koulu`,
 * `sokeritehdas`). Unknown ids fail fast instead of
 * silently behaving like the station.
 */
export const ARENA_RULE_IDS: readonly ArenaRuleId[] = ['station', 'mesku', 'kkauppa', 'tyovaentalo', 'koulu', 'sokeritehdas'];

/** The station's item places. The work hall has the station's floor plan, so it shares the points. */
const STATION_POINTS: readonly ItemPlace[] = [{ x: 110, y: 190 }, { x: 274, y: 138 }, { x: 192, y: 176 }];

/**
 * The arena table. Every arena has one fixed event; Deathmatch's shrinking zone
 * stays a mode rule, so no arena/mode combination needs a new branch. Each
 * event costs a fighter who never leaves its band 20 HP. See
 * `docs/ARENA_EVENTS.md`.
 *
 * - Station: an express passes along the back edge of the platform (40 s cycle,
 *   4 s warning, 2 s pass).
 * - Work hall: a dance line crosses the middle of the yard (35 s, 3.5 s, 2.5 s).
 * - Mesku: a moped convoy rides along the front of the street (30 s, 3 s, 2 s).
 * - School yard: the recess rush runs across the front middle (37.5 s, 3.5 s, 2.5 s).
 * - Sugar factory: a shunting engine pushes sugar beet wagons along the back
 *   track (32.5 s, 4 s, 3 s).
 * - K-kauppa shelf: a 45 s cycle whose final 3 s are the warning and whose final
 *   2 s are the collapse, hurting the strip in front of the back-wall shelf.
 */
export const ARENA_RULES: Readonly<Record<ArenaRuleId, ArenaRules>> = {
  station: {
    id: 'station',
    hazard: {
      periodTicks: 2400,
      warningTicks: 240,
      activeTicks: 120,
      band: { minY: 124, maxY: 146 },
      damagePerTick: 2,
      damageEveryTicks: 12,
    },
    // Someone forgot an umbrella on the platform.
    items: ['bottle', 'racket', 'umbrella'],
    spawnPoints: STATION_POINTS,
    stageItems: [{ kind: 'racket', x: 192, y: 166 }],
  },
  mesku: {
    id: 'mesku',
    hazard: {
      periodTicks: 1800,
      warningTicks: 180,
      activeTicks: 120,
      band: { minY: 182, maxY: 204 },
      damagePerTick: 2,
      damageEveryTicks: 12,
    },
    items: ['bottle', 'umbrella', 'racket', 'crate'],
    spawnPoints: [{ x: 120, y: 140 }, { x: 264, y: 188 }, { x: 192, y: 138 }],
    stageItems: [{ kind: 'bottle', x: 128, y: 166 }, { kind: 'bottle', x: 256, y: 166 }],
  },
  tyovaentalo: {
    id: 'tyovaentalo',
    hazard: {
      periodTicks: 2100,
      warningTicks: 210,
      activeTicks: 150,
      band: { minY: 154, maxY: 176 },
      damagePerTick: 2,
      damageEveryTicks: 15,
    },
    items: ['chair', 'bottle', 'broom'],
    spawnPoints: STATION_POINTS,
    stageItems: [{ kind: 'chair', x: 192, y: 166 }],
  },
  koulu: {
    id: 'koulu',
    hazard: {
      periodTicks: 2250,
      warningTicks: 210,
      activeTicks: 150,
      band: { minY: 160, maxY: 184 },
      damagePerTick: 2,
      damageEveryTicks: 15,
    },
    // A racket left from PE, a classroom chair and the caretaker's broom.
    items: ['racket', 'chair', 'broom'],
    // All of them outside the rush lane.
    spawnPoints: [{ x: 110, y: 196 }, { x: 274, y: 144 }, { x: 192, y: 150 }],
    stageItems: [{ kind: 'racket', x: 150, y: 132 }, { kind: 'chair', x: 234, y: 132 }],
  },
  sokeritehdas: {
    id: 'sokeritehdas',
    // A heavy, slow shunt: longer warning than the crowds and a longer pass than the express.
    hazard: {
      periodTicks: 1950,
      warningTicks: 240,
      activeTicks: 180,
      band: { minY: 124, maxY: 150 },
      damagePerTick: 2,
      damageEveryTicks: 18,
    },
    items: ['crate', 'broom', 'bottle'],
    // All of them clear of the wagon's track.
    spawnPoints: [{ x: 110, y: 190 }, { x: 274, y: 160 }, { x: 192, y: 196 }],
    stageItems: [{ kind: 'crate', x: 192, y: 170 }],
  },
  kkauppa: {
    id: 'kkauppa',
    items: ['crate', 'bottle', 'broom'],
    // All below the shelf hazard's band.
    spawnPoints: [{ x: 120, y: 188 }, { x: 264, y: 188 }, { x: 192, y: 196 }],
    stageItems: [{ kind: 'crate', x: 192, y: 166 }],
    hazard: {
      periodTicks: 2700,
      warningTicks: 180,
      activeTicks: 120,
      band: { minY: 124, maxY: 156 },
      damagePerTick: 1,
      damageEveryTicks: 6,
    },
  },
};

/**
 * Fail fast on a mistuned row instead of shipping a hazard that can never be
 * escaped or never fires. A band is only required to be a valid interval;
 * keeping it inside the playable bounds is asserted by the arena tests so this
 * module does not import the simulation bounds and create an import cycle.
 */
export function validateArenaRules(rules: ArenaRules): void {
  if (!ARENA_RULE_IDS.includes(rules.id)) throw new Error(`Unknown arena rule id: ${String(rules.id)}`);
  if (!rules.items.length) throw new Error(`Arena ${rules.id} needs at least one item kind`);
  if (!rules.spawnPoints.length) throw new Error(`Arena ${rules.id} needs at least one spawn point`);
  const hazard = rules.hazard;
  if (!hazard) return;
  const integer = (value: number, name: string, minimum: number): void => {
    if (!Number.isSafeInteger(value) || value < minimum) {
      throw new Error(`Arena hazard ${name} must be a safe integer >= ${minimum}: ${value}`);
    }
  };
  integer(hazard.periodTicks, 'periodTicks', 1);
  integer(hazard.warningTicks, 'warningTicks', 0);
  integer(hazard.activeTicks, 'activeTicks', 1);
  integer(hazard.damagePerTick, 'damagePerTick', 1);
  integer(hazard.damageEveryTicks, 'damageEveryTicks', 1);
  if (hazard.warningTicks + hazard.activeTicks > hazard.periodTicks) {
    throw new Error('Arena hazard warning and active windows must fit inside the cycle');
  }
  const { minY, maxY } = hazard.band;
  if (!Number.isFinite(minY) || !Number.isFinite(maxY) || minY > maxY) {
    throw new Error(`Arena hazard band must be a finite interval: ${minY}..${maxY}`);
  }
}

for (const rules of Object.values(ARENA_RULES)) validateArenaRules(rules);

/**
 * Rules for the state's arena. An absent id means the station, exactly like an
 * absent mode means Score Brawl. An unknown runtime id throws rather than
 * falling back silently.
 */
export function arenaRules(arena?: ArenaId): ArenaRules {
  if (arena === undefined) return ARENA_RULES.station;
  const rules = (ARENA_RULES as Readonly<Record<string, ArenaRules>>)[arena];
  if (!rules) throw new Error(`Unknown arena id: ${String(arena)}`);
  return rules;
}

/**
 * The hazard a match actually plays with: its arena's, unless the match was
 * created with events switched off.
 */
export function activeHazard(match: { readonly arena?: ArenaId; readonly hazards?: boolean }): ArenaHazard | null {
  return match.hazards === false ? null : arenaRules(match.arena).hazard;
}

/** Idle, warning or active part of the hazard cycle at `tick`. */
export type HazardPhase = 'idle' | 'warning' | 'active';

/** First dangerous tick of the cycle. */
export function hazardActiveStart(hazard: ArenaHazard): number {
  return hazard.periodTicks - hazard.activeTicks;
}

/** First warning (telegraph) tick of the cycle. */
export function hazardWarningStart(hazard: ArenaHazard): number {
  return hazardActiveStart(hazard) - hazard.warningTicks;
}

/**
 * Hazard phase at a simulation tick. Negative or non-finite ticks are `idle`
 * so presentation code can call this defensively without inventing a phase.
 */
export function hazardPhaseAt(tick: number, hazard: ArenaHazard | null): HazardPhase {
  if (!hazard || !Number.isFinite(tick) || tick < 0) return 'idle';
  const phase = tick % hazard.periodTicks;
  if (phase >= hazardActiveStart(hazard)) return 'active';
  if (phase >= hazardWarningStart(hazard)) return 'warning';
  return 'idle';
}

/**
 * True on the ticks where a fighter inside the band loses HP. The cadence is
 * anchored to the first active tick, so every active window deals the same
 * number of instances.
 */
export function isHazardDamageTick(tick: number, hazard: ArenaHazard | null): boolean {
  if (!hazard || hazardPhaseAt(tick, hazard) !== 'active') return false;
  const phase = tick % hazard.periodTicks;
  return (phase - hazardActiveStart(hazard)) % hazard.damageEveryTicks === 0;
}

/** Both band bounds are inclusive, matching the zone's range semantics. */
export function isInsideHazardBand(y: number, band: HazardBand): boolean {
  return Number.isFinite(y) && y >= band.minY && y <= band.maxY;
}
