import { FIGHTER_PLATE_SIZE } from './fighterMarker';
import { clampPlatePoint, separatePlates, type PlatePoint } from './plateSeparation';

/**
 * Crowd readability: a numberplate fades as other plates and other fighters'
 * bodies cover it, and is moved apart from the plates it would overlap, so an
 * eight-fighter pile stays legible. Presentation only: no simulation, protocol or
 * balance input. No Phaser import here, so the rules are unit-tested without a scene.
 */

/** A box in logical pixels. `x` and `y` are the centre. */
export interface Rect { x: number; y: number; width: number; height: number }

/** Lowest alpha a plate can reach. Bot plates fade further than human plates. */
export const PLATE_FLOOR_ALPHA = { human: 0.85, bot: 0.4 } as const;
/** Coverage (0..1 of the plate area) where fading begins and where the floor is reached. */
export const PLATE_FADE_START = 0.2;
export const PLATE_FADE_FULL = 0.8;
/** Time constant of the fade and of a plate's move, so a plate eases rather than flickers. */
export const PLATE_EASE_MS = 120;
/** A fighter that has just come back from being out is shown fully for this long. */
export const PLATE_RESTORE_MS = 1500;
/** A long frame gap (hidden tab, stall) moves the fade by at most this much. */
const MAX_STEP_MS = 200;
const SETTLE = 0.005;

/** Standing and lying body boxes, measured from the feet. The art is 88x112 at 0.5 scale. */
const STANDING_BODY = { width: 24, height: 50 };
const LYING_BODY = { width: 40, height: 16 };

export const fighterBodyBox = (feet: { x: number; y: number }, lying: boolean): Rect => {
  const size = lying ? LYING_BODY : STANDING_BODY;
  return { x: feet.x, y: feet.y - size.height / 2, width: size.width, height: size.height };
};

export const plateBox = (x: number, y: number): Rect =>
  ({ x, y, width: FIGHTER_PLATE_SIZE.width, height: FIGHTER_PLATE_SIZE.height });

const clamp01 = (value: number): number => (Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0);

/** Area both boxes share; zero when they only touch. */
export function overlapArea(a: Rect, b: Rect): number {
  const width = Math.min(a.x + a.width / 2, b.x + b.width / 2) - Math.max(a.x - a.width / 2, b.x - b.width / 2);
  const height = Math.min(a.y + a.height / 2, b.y + b.height / 2) - Math.max(a.y - a.height / 2, b.y - b.height / 2);
  return width > 0 && height > 0 ? width * height : 0;
}

export interface CrowdBox { plate: Rect; body: Rect }

/**
 * Share (0..1) of fighter `index`'s plate covered by the other plates and the
 * other fighters' bodies. Summed and clamped, so a plate under two neighbours
 * reads more covered than one under a single neighbour. Measured on the anchors,
 * so the fade reports how crowded a fighter is even after its plate is moved.
 */
export function plateCoverage(index: number, boxes: readonly CrowdBox[]): number {
  const plate = boxes[index]!.plate;
  const area = plate.width * plate.height;
  if (area <= 0) return 0;
  let covered = 0;
  boxes.forEach((other, otherIndex) => {
    if (otherIndex === index) return;
    covered += overlapArea(plate, other.plate) + overlapArea(plate, other.body);
  });
  return clamp01(covered / area);
}

export interface CrowdAlphaInput {
  coverage: number;
  bot: boolean;
  /** The online viewer's own plate: always opaque. */
  own: boolean;
  /** Within the restore window after a respawn: shown in full. */
  restoring: boolean;
  /** A team-mode plate: its team colour and shape are the cue, so it is never faded. */
  team: boolean;
}

/** The alpha a plate is heading for. Smoothing is a separate step. */
export function crowdPlateTargetAlpha({ coverage, bot, own, restoring, team }: CrowdAlphaInput): number {
  if (own || restoring || team) return 1;
  const floor = bot ? PLATE_FLOOR_ALPHA.bot : PLATE_FLOOR_ALPHA.human;
  const t = clamp01((clamp01(coverage) - PLATE_FADE_START) / (PLATE_FADE_FULL - PLATE_FADE_START));
  const eased = t * t * (3 - 2 * t);
  return 1 - (1 - floor) * eased;
}

/** Moves `current` toward `target` over time. Reduced motion sets the value at once. */
export function easeTowards(current: number, target: number, elapsedMs: number, reducedMotion: boolean): number {
  if (reducedMotion) return target;
  const k = 1 - Math.exp(-Math.max(0, elapsedMs) / PLATE_EASE_MS);
  const next = current + (target - current) * k;
  return Math.abs(target - next) < SETTLE ? target : next;
}

export interface CrowdPlateEntry extends CrowdBox {
  id: string;
  bot: boolean;
  /** The online viewer's own fighter. */
  own: boolean;
  /** Fights for a team in a team mode. */
  team: boolean;
  /** Knocked out, waiting to respawn, or eliminated. */
  out: boolean;
  /** Lying on the floor (knocked down, KO or out): its plate keeps its anchor and the standing plates move around it. */
  lying: boolean;
}

export interface CrowdPlateReading {
  id: string;
  /** Where the plate is drawn now: its anchor, moved apart from the plates it would overlap. */
  x: number;
  y: number;
  /** The anchor: the spot above its fighter's head. */
  anchorX: number;
  anchorY: number;
  alpha: number;
  coverage: number;
  bot: boolean;
  own: boolean;
  team: boolean;
  restoring: boolean;
}

interface Track {
  alpha: number;
  wasOut: boolean;
  restoreUntil: number;
  reading: CrowdPlateReading;
}

/**
 * Keeps each plate's alpha and its offset from its anchor between frames. Positions
 * are not eased: a plate is drawn where this frame's separation puts it, so it never
 * trails its fighter or overlaps another plate. Only the alpha eases. The offset is
 * remembered, so a plate keeps its side while that spot stays clear (hysteresis).
 * Coming back from being out restores the plate for `PLATE_RESTORE_MS`.
 */
export class CrowdPlateFader {
  private readonly tracks = new Map<string, Track>();
  /** Each plate's offset from its anchor on the last frame: the hysteresis memory. */
  private readonly offsets = new Map<string, PlatePoint>();
  private lastNow: number | null = null;

  /** Updates every listed plate and returns the readings in the same order. */
  update(now: number, entries: readonly CrowdPlateEntry[], reducedMotion: boolean): CrowdPlateReading[] {
    const step = this.lastNow === null ? 0 : Math.min(MAX_STEP_MS, Math.max(0, now - this.lastNow));
    this.lastNow = now;
    const live = new Set(entries.map(entry => entry.id));
    for (const id of [...this.tracks.keys()]) if (!live.has(id)) this.forget(id);
    const placed = separatePlates(entries.map(entry => ({
      id: entry.id, x: entry.plate.x, y: entry.plate.y, priority: entry.lying || entry.out,
    })), this.offsets);
    return entries.map((entry, index) => {
      const coverage = plateCoverage(index, entries);
      const spot = placed.get(entry.id)!;
      const home = clampPlatePoint({ x: entry.plate.x, y: entry.plate.y });
      this.offsets.set(entry.id, { x: spot.x - home.x, y: spot.y - home.y });
      let track = this.tracks.get(entry.id);
      const fresh = track === undefined;
      if (!track) {
        track = { alpha: 1, wasOut: entry.out, restoreUntil: -Infinity, reading: this.blankReading(entry, spot, coverage) };
        this.tracks.set(entry.id, track);
      }
      if (track.wasOut && !entry.out) track.restoreUntil = now + PLATE_RESTORE_MS;
      track.wasOut = entry.out;
      const restoring = now < track.restoreUntil;
      const target = crowdPlateTargetAlpha({ coverage, bot: entry.bot, own: entry.own, restoring, team: entry.team });
      track.alpha = fresh ? target : easeTowards(track.alpha, target, step, reducedMotion);
      track.reading = {
        id: entry.id, x: spot.x, y: spot.y, anchorX: entry.plate.x, anchorY: entry.plate.y,
        alpha: track.alpha, coverage, bot: entry.bot, own: entry.own, team: entry.team, restoring,
      };
      return track.reading;
    });
  }

  forget(id: string): void {
    this.tracks.delete(id);
    this.offsets.delete(id);
  }

  /** Read-only diagnostics for browser checks. */
  diagnostics(): CrowdPlateReading[] {
    return Array.from(this.tracks.values(), track => track.reading);
  }

  private blankReading(entry: CrowdPlateEntry, spot: { x: number; y: number }, coverage: number): CrowdPlateReading {
    return {
      id: entry.id, x: spot.x, y: spot.y, anchorX: entry.plate.x, anchorY: entry.plate.y, alpha: 1, coverage,
      bot: entry.bot, own: entry.own, team: entry.team, restoring: false,
    };
  }
}
