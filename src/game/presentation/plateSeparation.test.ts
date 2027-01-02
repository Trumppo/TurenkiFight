import { describe, expect, it } from 'vitest';
import { FIGHTER_PLATE_SIZE, fighterMarkerOffset } from './fighterMarker';
import { PLATE_FIELD, PLATE_GAP, platesClear, separatePlates, type PlateAnchor, type PlatePoint } from './plateSeparation';

const ids = Array.from({ length: 8 }, (_, index) => `P${index + 1}`);
type Spot = { id: string; x: number; y: number };

/** The anchors the scenes pass: fighter position plus the fan offset, x kept on the canvas as in localFighterMarkerPosition. */
const anchorsOf = (spots: readonly Spot[]): PlateAnchor[] => spots.map(spot => {
  const offset = fighterMarkerOffset(spot.id);
  return { id: spot.id, x: Math.min(370, Math.max(14, spot.x + offset.x)), y: spot.y + offset.y };
});

const crowd2: Spot[] = [{ id: 'P1', x: 300, y: 170 }, { id: 'P2', x: 282, y: 170 }];
const crowd4: Spot[] = [{ id: 'P1', x: 300, y: 170 }, { id: 'P2', x: 276, y: 170 }, { id: 'P3', x: 288, y: 158 }, { id: 'P4', x: 270, y: 158 }];
const crowd8: Spot[] = ids.map((id, index) => ({ id, x: 300 + (index % 4) * 12, y: 170 + Math.floor(index / 4) * 12 }));
const spread8: Spot[] = ids.map((id, index) => ({ id, x: 30 + index * 40, y: 170 }));
const layouts = { crowd2, crowd4, crowd8, spread8 };

const offsetOf = (anchor: PlateAnchor, placed: PlatePoint) => Math.hypot(placed.x - anchor.x, placed.y - anchor.y);

function overlapping(placed: Map<string, PlatePoint>): string[] {
  const entries = [...placed];
  const pairs: string[] = [];
  for (let i = 0; i < entries.length; i++) for (let j = i + 1; j < entries.length; j++) {
    if (!platesClear(entries[i]![1], entries[j]![1])) pairs.push(`${entries[i]![0]}/${entries[j]![0]}`);
  }
  return pairs;
}

/** Deterministic pseudo-random numbers, so a failure reproduces. */
function generator(seed: number): () => number {
  let state = seed;
  return () => (state = (state * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
}

const percentile = (values: number[], share: number): number => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(share * (sorted.length - 1))]!;
};

describe('plate separation', () => {
  it('a plate needs a gap of one pixel beyond its size in x or in y', () => {
    const a = { x: 100, y: 100 };
    expect(platesClear(a, { x: 100 + FIGHTER_PLATE_SIZE.width + PLATE_GAP, y: 100 })).toBe(true);
    expect(platesClear(a, { x: 100 + FIGHTER_PLATE_SIZE.width + PLATE_GAP - 1, y: 100 })).toBe(false);
    expect(platesClear(a, { x: 100, y: 100 + FIGHTER_PLATE_SIZE.height + PLATE_GAP })).toBe(true);
    expect(platesClear(a, { x: 100, y: 100 + FIGHTER_PLATE_SIZE.height + PLATE_GAP - 1 })).toBe(false);
  });

  it.each(Object.entries(layouts))('%s: no two plates overlap', (_, spots) => {
    expect(overlapping(separatePlates(anchorsOf(spots)))).toEqual([]);
  });

  it.each(Object.entries(layouts))('%s: every plate is inside the canvas and below the HUD band', (_, spots) => {
    for (const point of separatePlates(anchorsOf(spots)).values()) {
      expect(point.x).toBeGreaterThanOrEqual(PLATE_FIELD.minX);
      expect(point.x).toBeLessThanOrEqual(PLATE_FIELD.maxX);
      expect(point.y).toBeGreaterThanOrEqual(PLATE_FIELD.minY);
      expect(point.y).toBeLessThanOrEqual(PLATE_FIELD.maxY);
    }
  });

  it('keeps the plates of a two, four and eight crowd within one row pitch (16 px) of their fighters', () => {
    // Two plates on the same spot: one stacks a row (15 px) above the other, the least possible move.
    for (const [name, spots] of Object.entries({ crowd2, crowd4, crowd8 })) {
      const anchors = anchorsOf(spots);
      const placed = separatePlates(anchors);
      const worst = Math.max(...anchors.map(anchor => offsetOf(anchor, placed.get(anchor.id)!)));
      expect(worst, `${name} largest offset`).toBeLessThanOrEqual(16);
    }
  });

  it('leaves an uncrowded plate exactly on its anchor', () => {
    const anchors = anchorsOf(spread8);
    const placed = separatePlates(anchors);
    for (const anchor of anchors) expect(offsetOf(anchor, placed.get(anchor.id)!)).toBe(0);
  });

  it('never moves the lowest slot off its anchor, since it is placed first', () => {
    for (const spots of [crowd2, crowd4, crowd8]) {
      const anchors = anchorsOf(spots);
      expect(separatePlates(anchors).get('P1')).toEqual({ x: anchors[0]!.x, y: anchors[0]!.y });
    }
  });

  it('a priority (lying) plate keeps its anchor, whichever slot it is in; the standing plate moves around it', () => {
    // Both on one spot. P1 stands, P2 lies: P2 keeps its anchor even though P1 is placed first by slot.
    const standingFirst = separatePlates([{ id: 'P1', x: 200, y: 106 }, { id: 'P2', x: 200, y: 106, priority: true }]);
    expect(standingFirst.get('P2')).toEqual({ x: 200, y: 106 });
    expect(platesClear(standingFirst.get('P1')!, standingFirst.get('P2')!)).toBe(true);
    expect(standingFirst.get('P1')).not.toEqual({ x: 200, y: 106 });

    // Same, with the lying plate in the lower slot: the result does not depend on slot order here.
    const lyingFirst = separatePlates([{ id: 'P1', x: 200, y: 106, priority: true }, { id: 'P2', x: 200, y: 106 }]);
    expect(lyingFirst.get('P1')).toEqual({ x: 200, y: 106 });
    expect(platesClear(lyingFirst.get('P1')!, lyingFirst.get('P2')!)).toBe(true);
  });

  it('an uncovered plate keeps its anchor even when covered plates come before it in slot order', () => {
    // P1 and P2 share a spot; P4 stands clear of both, one row above. P2 must not take P4's spot.
    const anchors = [{ id: 'P1', x: 200, y: 106 }, { id: 'P2', x: 200, y: 106 }, { id: 'P4', x: 200, y: 91 }];
    expect(separatePlates(anchors).get('P4')).toEqual({ x: 200, y: 91 });
  });

  it('a covered plate keeps its previous side while that spot is still clear (no flip)', () => {
    const stacked = [{ id: 'P1', x: 200, y: 106 }, { id: 'P2', x: 200, y: 106 }];
    // With no memory P2 goes up; with its last offset (one plate width to the right) it stays on the right.
    expect(separatePlates(stacked).get('P2')).toEqual({ x: 200, y: 91 });
    expect(separatePlates(stacked, new Map([['P2', { x: 19, y: 0 }]])).get('P2')).toEqual({ x: 219, y: 106 });
  });

  it('an uncovered plate goes back to its anchor, even if it had been displaced last frame', () => {
    const apart = [{ id: 'P1', x: 200, y: 106 }, { id: 'P2', x: 300, y: 106 }];
    expect(separatePlates(apart, new Map([['P2', { x: -19, y: 0 }]])).get('P2')).toEqual({ x: 300, y: 106 });
  });

  it('gives the same positions whatever order the anchors arrive in', () => {
    const anchors = anchorsOf(crowd8);
    const forward = separatePlates(anchors);
    const backward = separatePlates([...anchors].reverse());
    expect([...backward.entries()].sort()).toEqual([...forward.entries()].sort());
  });

  it('keeps random crowds of eight overlap-free with small offsets, as the arena is laid out', () => {
    const next = generator(7);
    const offsets: number[] = [];
    for (let trial = 0; trial < 300; trial++) {
      // Feet stay in the arena's y band (ARENA_BOUNDS 124..204); the x band is 16..368.
      const centreX = 16 + next() * 352, centreY = 124 + next() * 80, spread = 12 + next() * 28;
      const spots = ids.map(id => ({
        id,
        x: Math.round(Math.min(368, Math.max(16, centreX + (next() - 0.5) * spread))),
        y: Math.round(Math.min(204, Math.max(124, centreY + (next() - 0.5) * spread * 0.6))),
      }));
      const anchors = anchorsOf(spots);
      const placed = separatePlates(anchors);
      expect(overlapping(placed), `trial ${trial}`).toEqual([]);
      for (const anchor of anchors) offsets.push(offsetOf(anchor, placed.get(anchor.id)!));
    }
    expect(percentile(offsets, 0.9)).toBeLessThanOrEqual(16);
  });

  it('moves a plate in whole pixels, so it does not jump by more than a few px when its fighter moves by one', () => {
    const next = generator(11);
    const changes: number[] = [];
    for (let trial = 0; trial < 200; trial++) {
      const spots = ids.map((id, index) => ({ id, x: 200 + Math.round(next() * 40) + index, y: 170 + Math.round(next() * 10) }));
      const before = separatePlates(anchorsOf(spots));
      const moved = spots.map((spot, index) => index === trial % 8 ? { ...spot, x: spot.x + 1 } : spot);
      const after = separatePlates(anchorsOf(moved));
      for (const id of ids) {
        const a = before.get(id)!, b = after.get(id)!;
        changes.push(Math.hypot(a.x - b.x, a.y - b.y));
      }
    }
    expect(percentile(changes, 0.95)).toBeLessThanOrEqual(3);
  });
});
