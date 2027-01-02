import { FIGHTER_PLATE_SIZE, playerMarkerLabel } from './fighterMarker';

/**
 * The logical canvas, as VIEWPORT.logicalWidth and logicalHeight in viewport.ts.
 * Kept here because viewport.ts reads the Vite environment at load, which the
 * browser test runner (and this pure module's callers) do not have.
 */
const LOGICAL_WIDTH = 384;
const LOGICAL_HEIGHT = 216;

/**
 * Separation of numberplates: a plate that would overlap another is moved to the
 * nearest free spot, so every number stays readable in a crowd. Presentation only.
 *
 * Deterministic and stable: plates are placed in slot order (P1 first, whatever
 * order the anchors arrive in), and each takes the nearest free whole-pixel offset
 * in a fixed order. The same anchors always give the same positions, and a
 * fighter's plate moves in one-pixel steps, so it does not jump or jitter.
 */

/**
 * A priority plate (its fighter lying down, knocked out or out) is placed first
 * and keeps its anchor whenever it is clear; standing plates move around it.
 */
export interface PlateAnchor { id: string; x: number; y: number; priority?: boolean }
export interface PlatePoint { x: number; y: number }

const PLATE_W = FIGHTER_PLATE_SIZE.width;
const PLATE_H = FIGHTER_PLATE_SIZE.height;
/** Clear space between two plates, in logical px. */
export const PLATE_GAP = 1;
/** The HUD covers the top 35 of 216 px of the arena (the eight-player spec measures this band). */
export const PLATE_HUD_BAND = 35;
const EDGE_MARGIN = 1;
/** Usable centres for a plate: inside the canvas, clear of the HUD band. */
export const PLATE_FIELD = {
  minX: EDGE_MARGIN + PLATE_W / 2,
  maxX: LOGICAL_WIDTH - EDGE_MARGIN - PLATE_W / 2,
  minY: PLATE_HUD_BAND + EDGE_MARGIN + PLATE_H / 2,
  maxY: LOGICAL_HEIGHT - EDGE_MARGIN - PLATE_H / 2,
} as const;

/** Offsets tried before the whole field is searched: a plate stays within about this many px of its fighter. */
export const PLATE_SEARCH_RADIUS = 28;

const slotOf = (id: string): number => Number(playerMarkerLabel(id)) - 1;

export const clampPlatePoint = (point: PlatePoint): PlatePoint => ({
  x: Math.min(PLATE_FIELD.maxX, Math.max(PLATE_FIELD.minX, point.x)),
  y: Math.min(PLATE_FIELD.maxY, Math.max(PLATE_FIELD.minY, point.y)),
});

const inField = (point: PlatePoint): boolean =>
  point.x >= PLATE_FIELD.minX && point.x <= PLATE_FIELD.maxX && point.y >= PLATE_FIELD.minY && point.y <= PLATE_FIELD.maxY;

/** True when two plates centred at `a` and `b` are at least a gap apart. */
export function platesClear(a: PlatePoint, b: PlatePoint): boolean {
  return Math.abs(a.x - b.x) >= PLATE_W + PLATE_GAP || Math.abs(a.y - b.y) >= PLATE_H + PLATE_GAP;
}

/** Whole-pixel offsets inside the search radius, nearest first; ties go upward, then left. */
const CANDIDATES: ReadonlyArray<readonly [number, number]> = (() => {
  const offsets: Array<[number, number]> = [];
  for (let dy = -PLATE_SEARCH_RADIUS; dy <= PLATE_SEARCH_RADIUS; dy++) {
    for (let dx = -PLATE_SEARCH_RADIUS; dx <= PLATE_SEARCH_RADIUS; dx++) {
      if (dx * dx + dy * dy <= PLATE_SEARCH_RADIUS * PLATE_SEARCH_RADIUS) offsets.push([dx, dy]);
    }
  }
  return offsets.sort((a, b) =>
    (a[0] ** 2 + a[1] ** 2) - (b[0] ** 2 + b[1] ** 2) || a[1] - b[1] || a[0] - b[0]);
})();

/** The nearest free spot in the whole field, for a crowd too dense for the search radius. */
function searchField(home: PlatePoint, placed: readonly PlatePoint[]): PlatePoint | undefined {
  let best: PlatePoint | undefined;
  let bestDistance = Infinity;
  for (let y = PLATE_FIELD.minY; y <= PLATE_FIELD.maxY; y++) {
    for (let x = PLATE_FIELD.minX; x <= PLATE_FIELD.maxX; x++) {
      const distance = (x - home.x) ** 2 + (y - home.y) ** 2;
      if (distance >= bestDistance) continue;
      if (placed.every(other => platesClear({ x, y }, other))) {
        best = { x, y };
        bestDistance = distance;
      }
    }
  }
  return best;
}

/**
 * Returns a non-overlapping position for every plate, keyed by id. A plate that
 * is already clear of the others stays on its anchor.
 */
export function separatePlates(anchors: readonly PlateAnchor[]): Map<string, PlatePoint> {
  // Priority plates first, then slot order: a knocked-down fighter's plate does not give way to a standing one.
  const ordered = [...anchors].sort((a, b) => Number(!!b.priority) - Number(!!a.priority) || slotOf(a.id) - slotOf(b.id));
  const placed: PlatePoint[] = [];
  const result = new Map<string, PlatePoint>();
  for (const anchor of ordered) {
    const home = clampPlatePoint({ x: anchor.x, y: anchor.y });
    let spot: PlatePoint | undefined;
    for (const [dx, dy] of CANDIDATES) {
      const candidate = { x: home.x + dx, y: home.y + dy };
      if (inField(candidate) && placed.every(other => platesClear(candidate, other))) {
        spot = candidate;
        break;
      }
    }
    spot ??= searchField(home, placed) ?? home;
    placed.push(spot);
    result.set(anchor.id, { x: spot.x, y: spot.y });
  }
  return result;
}
