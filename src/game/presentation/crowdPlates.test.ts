import { describe, expect, it } from 'vitest';
import { fighterMarkerOffset } from './fighterMarker';
import {
  CrowdPlateFader, crowdPlateTargetAlpha, type CrowdPlateEntry, easeTowards, fighterBodyBox, overlapArea,
  PLATE_EASE_MS, PLATE_FADE_START, PLATE_FLOOR_ALPHA, PLATE_RESTORE_MS, plateBox, plateCoverage,
} from './crowdPlates';

const atAlpha = (coverage: number, bot: boolean) =>
  crowdPlateTargetAlpha({ coverage, bot, own: false, restoring: false, team: false });

describe('crowd plate alpha target', () => {
  it('leaves a plate fully opaque when nothing covers it', () => {
    expect(atAlpha(0, false)).toBe(1);
    expect(atAlpha(0, true)).toBe(1);
    expect(atAlpha(PLATE_FADE_START, false)).toBe(1);
  });

  it('reaches the floor for a fully covered plate, with bots lower than humans', () => {
    expect(atAlpha(1, false)).toBeCloseTo(PLATE_FLOOR_ALPHA.human, 9);
    expect(atAlpha(1, true)).toBeCloseTo(PLATE_FLOOR_ALPHA.bot, 9);
    expect(PLATE_FLOOR_ALPHA.bot).toBeLessThan(PLATE_FLOOR_ALPHA.human);
  });

  it('fades progressively, never below its floor, and never a hard switch', () => {
    for (const bot of [false, true]) {
      const floor = bot ? PLATE_FLOOR_ALPHA.bot : PLATE_FLOOR_ALPHA.human;
      let previous = 1;
      const values: number[] = [];
      for (let step = 0; step <= 20; step++) {
        const alpha = atAlpha(step / 20, bot);
        expect(alpha).toBeGreaterThanOrEqual(floor - 1e-9);
        expect(alpha).toBeLessThanOrEqual(previous + 1e-9);
        previous = alpha;
        values.push(alpha);
      }
      // Many intermediate values, not only the two ends.
      const between = values.filter(value => value > floor + 0.02 && value < 0.98);
      expect(between.length, `${bot ? 'bot' : 'human'} intermediate alphas`).toBeGreaterThanOrEqual(5);
    }
  });

  it('never shows a bot plate more opaque than a human plate under the same cover', () => {
    for (let step = 0; step <= 20; step++) {
      expect(atAlpha(step / 20, true)).toBeLessThanOrEqual(atAlpha(step / 20, false) + 1e-9);
    }
  });

  it('keeps the viewer\'s own plate opaque and restored plates opaque, however crowded', () => {
    expect(crowdPlateTargetAlpha({ coverage: 1, bot: false, own: true, restoring: false, team: false })).toBe(1);
    expect(crowdPlateTargetAlpha({ coverage: 1, bot: true, own: false, restoring: true, team: false })).toBe(1);
  });

  it('never fades a team-mode plate, whose team colour and shape are its cue', () => {
    for (const bot of [false, true]) {
      expect(crowdPlateTargetAlpha({ coverage: 1, bot, own: false, restoring: false, team: true })).toBe(1);
    }
  });

  it('treats an invalid coverage as uncovered, and clamps an overfull one', () => {
    expect(atAlpha(Number.NaN, false)).toBe(1);
    expect(atAlpha(-0.5, false)).toBe(1);
    expect(atAlpha(3, false)).toBeCloseTo(PLATE_FLOOR_ALPHA.human, 9);
  });
});

describe('crowd plate smoothing', () => {
  it('eases toward the target over time instead of jumping', () => {
    const once = easeTowards(1, 0.6, PLATE_EASE_MS, false);
    expect(once).toBeGreaterThan(0.6);
    expect(once).toBeLessThan(1);
    expect(easeTowards(once, 0.6, PLATE_EASE_MS, false)).toBeLessThan(once);
  });

  it('does not move on a zero-length frame and converges on the target', () => {
    expect(easeTowards(0.8, 0.5, 0, false)).toBe(0.8);
    let value = 1;
    for (let frame = 0; frame < 200; frame++) value = easeTowards(value, 0.5, 50, false);
    expect(value).toBe(0.5);
  });

  it('sets the value at once under reduced motion', () => {
    expect(easeTowards(1, 0.5, 0, true)).toBe(0.5);
    expect(easeTowards(0.5, 1, 16, true)).toBe(1);
  });
});

describe('crowd plate coverage', () => {
  const box = (x: number, y: number) => ({ plate: plateBox(x, y), body: fighterBodyBox({ x, y: y + 64 }, false) });

  it('is zero for a plate with no neighbours, and for plates that only touch', () => {
    expect(plateCoverage(0, [box(100, 100)])).toBe(0);
    // Plates 18 px apart share an edge and no area.
    expect(plateCoverage(0, [box(100, 100), box(118, 100)])).toBe(0);
    expect(plateCoverage(0, [box(100, 100), box(300, 100)])).toBe(0);
  });

  it('is full for a plate exactly under another plate, and counts every neighbour', () => {
    expect(plateCoverage(0, [box(100, 100), box(100, 100)])).toBe(1);
    const half = plateBox(109, 100); // overlaps the left half of the first plate
    const covered = plateCoverage(0, [{ plate: plateBox(100, 100), body: plateBox(0, -500) }, { plate: half, body: plateBox(0, -500) }]);
    expect(covered).toBeCloseTo(0.5, 9);
  });

  it('counts another fighter\'s body as cover, and never its own body', () => {
    const plate = plateBox(100, 100);
    const body = fighterBodyBox({ x: 100, y: 120 }, false); // top at y 70, over the plate
    expect(overlapArea(plate, body)).toBeGreaterThan(0);
    expect(plateCoverage(0, [{ plate, body }])).toBe(0);
    expect(plateCoverage(0, [{ plate, body }, { plate: plateBox(300, 300), body }])).toBeCloseTo(
      overlapArea(plate, body) / (18 * 14), 9);
  });

  it('keeps an eight-fighter pile covered and a separated pair uncovered', () => {
    // Eight fighters in a tight cluster, each at its own fan offset (as in the match).
    const cluster = Array.from({ length: 8 }, (_, index) => {
      const x = 300 + (index % 4) * 12;
      const y = 170 + Math.floor(index / 4) * 12;
      const offset = fighterMarkerOffset(`P${index + 1}`);
      return { plate: plateBox(x + offset.x, y + offset.y), body: fighterBodyBox({ x, y }, false) };
    });
    const pile = cluster.map((_, index) => plateCoverage(index, cluster));
    expect(Math.min(...pile)).toBeGreaterThan(PLATE_FADE_START);

    const pair = [box(100, 170), box(300, 170)];
    expect(pair.map((_, index) => plateCoverage(index, pair))).toEqual([0, 0]);
  });
});

function entry(id: string, x: number, y: number, extra: Partial<CrowdPlateEntry> = {}): CrowdPlateEntry {
  return {
    id, plate: plateBox(x, y - 64), body: fighterBodyBox({ x, y }, false),
    bot: false, own: false, team: false, out: false, lying: false, ...extra,
  };
}

describe('CrowdPlateFader', () => {
  it('starts a newly seen plate at its target, then eases on later frames', () => {
    const fader = new CrowdPlateFader();
    const crowded = [entry('P1', 200, 170), entry('P2', 204, 170)];
    const first = fader.update(0, crowded, false);
    expect(first[0]!.alpha).toBeCloseTo(crowdPlateTargetAlpha({ coverage: first[0]!.coverage, bot: false, own: false, restoring: false, team: false }), 9);
    expect(first[0]!.alpha).toBeLessThan(1);

    const apart = [entry('P1', 200, 170), entry('P2', 400, 170)];
    const eased = fader.update(16, apart, false)[0]!;
    expect(eased.alpha).toBeGreaterThan(first[0]!.alpha);
    expect(eased.alpha).toBeLessThan(1);
    let settled = eased;
    for (let frame = 0; frame < 100; frame++) settled = fader.update(16 + frame * 50, apart, false)[0]!;
    expect(settled.alpha).toBe(1);
    expect(settled.coverage).toBe(0);
  });

  it('never flickers: a plate in a frame-by-frame flicker of cover changes by a small step', () => {
    const fader = new CrowdPlateFader();
    const crowded = [entry('P1', 200, 170), entry('P2', 204, 170)];
    const apart = [entry('P1', 200, 170), entry('P2', 400, 170)];
    let previous = fader.update(0, crowded, false)[0]!.alpha;
    let largest = 0;
    for (let frame = 1; frame <= 120; frame++) {
      const alpha = fader.update(frame * 16, frame % 2 ? apart : crowded, false)[0]!.alpha;
      largest = Math.max(largest, Math.abs(alpha - previous));
      previous = alpha;
    }
    expect(largest).toBeLessThan(0.25);
  });

  it('caps a long stall to one capped step of fade', () => {
    const stalled = new CrowdPlateFader();
    const normal = new CrowdPlateFader();
    const apart = [entry('P1', 200, 170), entry('P2', 400, 170)];
    const crowded = [entry('P1', 200, 170), entry('P2', 204, 170)];
    stalled.update(0, apart, false);
    normal.update(0, apart, false);
    expect(stalled.update(10_000, crowded, false)[0]!.alpha).toBeCloseTo(normal.update(200, crowded, false)[0]!.alpha, 9);
  });

  it('sets the value at once under reduced motion', () => {
    const fader = new CrowdPlateFader();
    const apart = [entry('P1', 200, 170), entry('P2', 400, 170)];
    const crowded = [entry('P1', 200, 170), entry('P2', 204, 170)];
    fader.update(0, apart, true);
    const reading = fader.update(16, crowded, true)[0]!;
    expect(reading.alpha).toBeCloseTo(crowdPlateTargetAlpha({ coverage: reading.coverage, bot: false, own: false, restoring: false, team: false }), 9);
  });

  it('keeps the viewer\'s own plate opaque when crowded, while a bot beside it fades', () => {
    const fader = new CrowdPlateFader();
    const pile = [
      entry('P1', 200, 170, { own: true }),
      entry('P2', 204, 170, { bot: true }),
      entry('P3', 206, 172),
    ];
    for (let frame = 0; frame < 60; frame++) fader.update(frame * 50, pile, false);
    const [own, bot, human] = fader.diagnostics();
    expect(own!.alpha).toBe(1);
    expect(bot!.alpha).toBeLessThan(human!.alpha);
    expect(human!.alpha).toBeLessThan(1);
  });

  it('shows a fighter in full for a while after it comes back from being out', () => {
    const fader = new CrowdPlateFader();
    const crowded = (out: boolean) => [entry('P1', 200, 170, { out }), entry('P2', 204, 170)];
    fader.update(0, crowded(false), false);
    for (let frame = 1; frame <= 60; frame++) fader.update(frame * 50, crowded(false), false);
    expect(fader.diagnostics()[0]!.alpha).toBeLessThan(1);

    fader.update(3_000, crowded(true), false);
    const returning = fader.update(3_050, crowded(false), false)[0]!;
    expect(returning.restoring).toBe(true);
    expect(returning.alpha).toBeLessThan(1); // eases back up, no jump
    let value = returning.alpha;
    for (let frame = 1; frame <= 12; frame++) value = fader.update(3_050 + frame * 50, crowded(false), false)[0]!.alpha;
    expect(value).toBe(1);
    expect(fader.diagnostics()[0]!.restoring).toBe(true);

    const restoreEnds = 3_050 + PLATE_RESTORE_MS;
    const later = fader.update(restoreEnds + 1, crowded(false), false)[0]!;
    expect(later.restoring).toBe(false);
    expect(later.alpha).toBeLessThan(1); // the crowd pulls the plate back down
  });

  it('moves a plate apart at once, with no position easing, and keeps it there frame to frame', () => {
    const apart = [entry('P1', 200, 170), entry('P2', 400, 170)];
    // P2 stands on P1's spot: its plate moves a row up (P2's anchor is y 106, P1's too).
    const stacked = [entry('P1', 200, 170), entry('P2', 200, 170)];

    const fader = new CrowdPlateFader();
    fader.update(0, apart, false);
    const moved = fader.update(16, stacked, false)[1]!;
    expect(moved.anchorY).toBe(106);
    expect(moved.y).toBe(91);
    expect(moved.x).toBe(200);
    for (let frame = 2; frame < 20; frame++) {
      const again = fader.update(frame * 16, stacked, false)[1]!;
      expect(again.y).toBe(91);
    }
  });

  it('never trails its anchor: an uncovered plate is drawn on it, even right after a fighter moved', () => {
    const fader = new CrowdPlateFader();
    const fromHere = [entry('P1', 200, 170), entry('P2', 400, 170)];
    const moved = [entry('P1', 240, 170), entry('P2', 400, 170)];
    fader.update(0, fromHere, false);
    const reading = fader.update(16, moved, false)[0]!;
    expect(reading.x).toBe(reading.anchorX);
    expect(reading.y).toBe(reading.anchorY);
  });

  it('forgets plates that leave the match', () => {
    const fader = new CrowdPlateFader();
    fader.update(0, [entry('P1', 200, 170), entry('P2', 204, 170)], false);
    fader.update(16, [entry('P1', 200, 170)], false);
    expect(fader.diagnostics().map(reading => reading.id)).toEqual(['P1']);
    fader.forget('P1');
    expect(fader.diagnostics()).toEqual([]);
  });
});
