import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cueForGameEvent } from '../src/game/presentation/audio/cueBridge';
import { fighterCues } from '../src/game/presentation/audio/combatCues';
import { CUE_SOUNDS } from '../src/game/presentation/audio/soundBank';
import { FIGHTER_SHEETS, SPECIAL_SHEETS } from '../src/game/presentation/fighterArt';
import { strikePose } from '../src/game/presentation/knockdownPose';
import {
  CALLOUT_MIN_Y, CALLOUT_TICKS, layoutCallouts, MAX_SPECIAL_CALLOUTS, SpecialCalloutLog, specialProgress, spinFacing,
  type CalloutBox,
} from '../src/game/presentation/specialEffects';
import { VIEWPORT } from '../src/game/presentation/viewport';
import { parseSpriteSheet } from '../src/game/presentation/spriteSheet';
import { LOOK_IDS, LOOK_SPECIALS } from '../src/game/session/playerIdentity';
import { SPECIAL_MOVES, SPECIALS } from '../src/game/simulation/specials';
import { createState, MOVES, step } from '../src/game/simulation/step';
import type { GameState, PlayerInput } from '../src/game/simulation/types';
// @ts-expect-error The art tools are plain JavaScript without declarations.
import { decodePng } from '../scripts/art/pixelkit.mjs';
// @ts-expect-error The art tools are plain JavaScript without declarations.
import { buildSpecialSheet } from '../scripts/art/specials.mjs';

const asset = (path: string) => readFileSync(new URL(`../public/${path}`, import.meta.url));

describe('special move art', () => {
  it('has a sheet for every costume', () => {
    expect(Object.keys(SPECIAL_SHEETS)).toEqual(Object.keys(FIGHTER_SHEETS));
  });

  it.each(LOOK_IDS)('%s is timed by its move and matches the generator', look => {
    const paths = SPECIAL_SHEETS[look]!;
    const json = JSON.parse(asset(paths.data).toString('utf8'));
    const sheet = parseSpriteSheet(json);
    const image = decodePng(asset(paths.image));
    const run = sheet.tags.get('special')!;
    const { startup, active, recovery } = SPECIALS[LOOK_SPECIALS[look]];
    expect(run.reduce((sum, frame) => sum + frame.duration, 0)).toBeCloseTo((startup + active + recovery) * 1000 / 60, 6);
    for (const frame of run) {
      expect(frame.x + frame.w).toBeLessThanOrEqual(image.width);
      expect(frame.y + frame.h).toBeLessThanOrEqual(image.height);
    }
    const built = buildSpecialSheet(look);
    expect(json).toEqual(JSON.parse(JSON.stringify(built.json)));
    expect(Buffer.from(image.data ?? []).equals(Buffer.from(built.sheet.data ?? []))).toBe(true);
  });

  it('shows the move running from the state alone', () => {
    let state = createState({ ids: ['P1', 'P2'], phase: 'fighting', specials: { P1: 'spin' } });
    state = step(state, [{ playerId: 'P1', moveX: 0, moveY: 0, jump: true, kick: true }]);
    expect(specialProgress(state.fighters[0]!)).toMatchObject({ move: 'spin', elapsed: 0, phase: 'windup' });
    const facings = new Set<number>();
    for (let tick = 0; tick < 30; tick++) {
      state = step(state, []);
      const facing = spinFacing(state.fighters[0]!);
      if (facing) facings.add(facing);
    }
    expect([...facings].sort()).toEqual([-1, 1]);
  });

  it('falls back to an ordinary strike pose and has a sound for every move', () => {
    for (const move of SPECIAL_MOVES) {
      expect(strikePose(move), move).toBeDefined();
      expect(CUE_SOUNDS[`special-${move}`], move).toBeDefined();
      expect(cueForGameEvent({ tick: 1, type: 'HitLanded', attacker: 'P1', target: 'P2', move }), move).not.toBeNull();
      expect(MOVES[move].damage).toBe(SPECIALS[move].damage);
    }
  });

  it('is heard once, when it starts, from two observed states', () => {
    const before = createState({ ids: ['P1', 'P2'], phase: 'fighting', specials: { P1: 'whistle' } });
    const started = step(before, [{ playerId: 'P1', moveX: 0, moveY: 0, jump: true, kick: true }]);
    expect(fighterCues(before, started)).toContain('special-whistle');
    expect(fighterCues(started, step(started, []))).not.toContain('special-whistle');
  });
});

/** P1 whistles on the first tick; the states that follow. */
function whistled(ticks: number): GameState[] {
  let state = createState({ ids: ['P1', 'P2'], phase: 'fighting', items: false, specials: { P1: 'whistle' } });
  state.fighters[1]!.x = 340;
  const states = [state];
  const start: PlayerInput[] = [{ playerId: 'P1', moveX: 0, moveY: 0, jump: true, kick: true }];
  for (let tick = 0; tick < ticks; tick++) states.push(state = step(state, tick ? [] : start));
  return states;
}

describe('special move name', () => {
  it('goes up once for one use and stays for its simulation time', () => {
    const states = whistled(CALLOUT_TICKS + 5);
    const log = new SpecialCalloutLog();
    log.observe(states[0]!);
    expect(log.list()).toEqual([]);
    for (let tick = 1; tick <= CALLOUT_TICKS; tick++) {
      log.observe(states[tick]!);
      log.observe(states[tick]!);
      expect(log.list(), String(tick)).toEqual([{ id: 'P1', move: 'whistle', since: states[1]!.tick }]);
    }
    // The move itself ended earlier; the name keeps its own time.
    expect(states[CALLOUT_TICKS]!.fighters[0]!.attackMove).toBeNull();
    log.observe(states[CALLOUT_TICKS + 1]!);
    expect(log.list()).toEqual([]);
  });

  it('is not renewed by a repeated or late state', () => {
    const states = whistled(CALLOUT_TICKS + 5);
    const log = new SpecialCalloutLog();
    for (const at of [3, 3, 1, 2, 10, 4, 10]) log.observe(states[at]!);
    expect(log.list()).toEqual([{ id: 'P1', move: 'whistle', since: states[3]!.tick }]);
    log.observe(states[CALLOUT_TICKS + 3]!);
    log.observe(states[5]!);
    expect(log.list()).toEqual([]);
  });

  it('is kept when a hit cancels the move and dropped when the user falls', () => {
    const states = whistled(6);
    const log = new SpecialCalloutLog();
    log.observe(states[2]!);
    const cancelled = structuredClone(states[3]!);
    Object.assign(cancelled.fighters[0]!, { attackMove: null, attackFrames: 0 });
    log.observe(cancelled);
    expect(log.list()).toHaveLength(1);
    const out = structuredClone(states[4]!);
    out.fighters[0]!.koTimer = 30;
    log.observe(out);
    expect(log.list()).toEqual([]);
  });

  it('names a second use again, also when nothing was seen between them', () => {
    const states = whistled(2);
    const log = new SpecialCalloutLog();
    log.observe(states[2]!);
    const again = structuredClone(states[1]!);
    again.tick = states[2]!.tick + 600;
    log.observe(again);
    expect(log.list()).toEqual([{ id: 'P1', move: 'whistle', since: again.tick }]);
  });

  it('is cleared outside a fight and by a new match', () => {
    const states = whistled(4);
    const log = new SpecialCalloutLog();
    for (const phase of ['results', 'countdown', 'lobby'] as const) {
      log.observe(states[2]!);
      expect(log.list()).toHaveLength(1);
      log.observe({ ...states[3]!, phase });
      expect(log.list(), phase).toEqual([]);
    }
    log.observe(states[4]!);
    log.observe(null);
    expect(log.list()).toEqual([]);
    // A rematch without a countdown: the server's ticks carry on.
    log.observe(states[2]!);
    log.observe({ ...states[0]!, tick: 900, startTick: 900 });
    expect(log.list()).toEqual([]);
  });

  it('is not shown for a use that no observed state had', () => {
    const states = whistled(80);
    const log = new SpecialCalloutLog();
    log.observe(states[0]!);
    log.observe(states[70]!);
    expect(log.list()).toEqual([]);
  });

  const overlap = (a: CalloutBox, b: CalloutBox) =>
    Math.abs(a.x - b.x) * 2 < a.width + b.width && Math.abs(a.y - b.y) * 2 < a.height + b.height;

  it('keeps eight names at once few, apart and inside the view', () => {
    const wanted = Array.from({ length: 8 }, (_, i) => ({
      id: `P${i + 1}`, x: i % 2 ? 376 : 8, y: i < 4 ? 20 : 90, width: 84, height: 12,
    }));
    const placed = layoutCallouts(wanted, []);
    expect(placed.length).toBe(MAX_SPECIAL_CALLOUTS);
    expect(placed[0]!.id).toBe('P1');
    for (const box of placed) {
      expect(box.x - box.width / 2).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width / 2).toBeLessThanOrEqual(VIEWPORT.logicalWidth);
      expect(box.y).toBeGreaterThanOrEqual(CALLOUT_MIN_Y);
      expect(placed.filter(other => overlap(box, other))).toEqual([box]);
    }
  });

  it('moves a name up past an obstacle, keeps it there and drops one with no room', () => {
    const wanted = { id: 'P1', x: 100, y: 100, width: 60, height: 12 };
    const tag = { x: 100, y: 100, width: 18, height: 10 };
    const [lifted] = layoutCallouts([wanted], [tag]);
    expect(lifted).toMatchObject({ y: 89, spot: 1 });
    expect(layoutCallouts([{ ...wanted, spot: 1 }], [])[0]).toMatchObject({ y: 89 });
    expect(layoutCallouts([wanted], [{ x: 100, y: 89, width: 80, height: 40 }])).toEqual([]);
  });

  it('goes beside a fighter who is too high up to be named from above', () => {
    const wanted = { id: 'P2', x: 130, y: CALLOUT_MIN_Y - 4, width: 60, height: 12 };
    const tag = { x: 121, y: CALLOUT_MIN_Y + 8, width: 18, height: 14 };
    const [placed] = layoutCallouts([wanted], [tag]);
    expect(placed).toMatchObject({ x: 180, y: CALLOUT_MIN_Y });
    expect(overlap(placed!, tag)).toBe(false);
  });
});
