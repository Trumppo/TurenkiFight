import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { ITEM_BLINK_TICKS } from '../src/game/simulation/items';
import { COUNTDOWN_TICKS, MATCH_TICKS, createState, step } from '../src/game/simulation/step';
import {
  BOT_TUNING, botInput, botItemIntent, isThrowDecisionTick,
} from '../src/game/input/botPolicy';
import type { Fighter, GameEvent, GameState, ModeId, PlayerInput, SimObject } from '../src/game/simulation/types';

/**
 * Bot items: fetching, throwing, bounds and combat preservation. Items are
 * picked up by walking over them; a bottle is thrown with punch.
 *
 * The fixtures below record how much eight bots use items. Earlier item fixtures
 * with a pickup button are in the git history of this file.
 */
const BOT_SEED = 0x5eed;
const BOT_IDS = Array.from({ length: 8 }, (_, index) => `P${index + 1}`);

const neutral = (playerId: string): PlayerInput => ({ playerId, moveX: 0, moveY: 0, jump: false });
const hash = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function withFighter(state: GameState, id: string, patch: Partial<Fighter>): GameState {
  return { ...state, fighters: state.fighters.map(fighter => fighter.id === id ? { ...fighter, ...patch } : fighter) };
}

function withObjects(state: GameState, objects: SimObject[]): GameState {
  return { ...state, objects };
}

function bottle(id: string, x: number, y: number): SimObject {
  return { id, kind: 'bottle', x, y, z: 0, state: 'ground' };
}

function heldBy(id: string, holder: string, x: number, y: number): SimObject {
  return { id, kind: 'bottle', x, y, z: 12, state: 'held', holder };
}

const atTick = (state: GameState, tick: number): GameState => ({ ...state, tick });

/** First throw decision tick at or after `from`. */
function throwTick(seed: number, playerId: string, from = 0): number {
  for (let tick = from; tick < from + BOT_TUNING.throwDecisionPeriod; tick++) {
    if (isThrowDecisionTick(seed, playerId, tick)) return tick;
  }
  throw new Error(`No throw decision tick within ${BOT_TUNING.throwDecisionPeriod} ticks`);
}

/**
 * A two-fighter scene with explicit positions. P2 is the bot under test and P1
 * the only target, so `nearestOpponent` is unambiguous.
 */
function scene(
  selfX: number,
  selfY: number,
  facing: 1 | -1,
  targetX: number,
  targetY: number,
  objects: SimObject[] = [],
): GameState {
  const base = createState(['P1', 'P2'], 'fighting');
  const placed = withFighter(
    withFighter(base, 'P1', { x: targetX, y: targetY, facing: facing === 1 ? -1 : 1 }),
    'P2',
    { x: selfX, y: selfY, facing },
  );
  return withObjects(placed, objects);
}

describe('bot fetch conditions', () => {
  it('walks to a nearby bottle near the target when nothing is attackable', () => {
    // Target is outside kick reach; a bottle 20 px above the bot is on the way.
    const nearby = atTick(scene(200, 160, 1, 260, 150, [bottle('O1', 200, 140)]), 1);
    expect(botItemIntent(nearby, 'P2', BOT_SEED)).toEqual({ action: 'fetch', objectId: 'O1' });
    const detour = botInput(nearby, 'P2', BOT_SEED);
    // Walking straight at the target would be moveX 1; the bottle wins instead.
    expect(detour.moveX).toBe(0);
    expect(detour.moveY).toBe(-1);
    expect(detour).not.toHaveProperty('grab');
  });

  it('never leaves an attackable target and ignores distant or just dropped bottles', () => {
    // Inside attack reach the bot must fight, not step aside for the bottle.
    const inFight = atTick(scene(200, 160, 1, 225, 160, [bottle('O1', 200, 140)]), 1);
    expect(botItemIntent(inFight, 'P2', BOT_SEED)).toBeNull();
    expect(botInput(inFight, 'P2', BOT_SEED).moveY).toBe(0);

    const cases: Array<[string, GameState]> = [
      // Beyond every profile's interest but the collector's, which P2 is not here.
      ['far from the bot', scene(360, 190, 1, 40, 130, [bottle('O1', 40, 190)])],
      ['just dropped by the bot', scene(200, 160, 1, 260, 160,
        [{ ...bottle('O1', 200, 140), blockedFor: 'P2', blockedUntil: 100 }])],
    ];
    for (const [label, base] of cases) {
      expect(botItemIntent(atTick(base, 1), 'P2', BOT_SEED), label).toBeNull();
      expect(botItemIntent(atTick(base, 1), 'P2', BOT_SEED), label).toBeNull();
    }
  });

  it('never fetches a second item while holding, attacking, stunned, airborne or knocked out', () => {
    const holding = scene(200, 160, 1, 260, 160, [heldBy('O1', 'P2', 200, 160), bottle('O2', 200, 140)]);
    for (let tick = 0; tick < BOT_TUNING.throwDecisionPeriod; tick++) {
      expect(botItemIntent(atTick(holding, tick), 'P2', BOT_SEED)?.action, `tick ${tick}`).not.toBe('fetch');
    }

    const base = scene(200, 160, 1, 260, 160, [bottle('O1', 200, 140)]);
    const blocked: Array<[string, Partial<Fighter>]> = [
      ['attacking', { attackMove: 'punch', attackFrames: 20 }],
      ['stunned', { hitstun: 1 }],
      ['airborne', { z: 12, vz: 2 }],
      ['knocked out', { koTimer: 1 }],
      ['eliminated', { eliminated: true }],
    ];
    for (const [label, patch] of blocked) {
      const state = atTick(withFighter(base, 'P2', patch), 1);
      expect(botItemIntent(state, 'P2', BOT_SEED), label).toBeNull();
    }
  });

  it('lets only one bot claim a contested bottle', () => {
    // P2 and P3 face each other over a single bottle. Both would be eligible;
    // the simulation's ordered pickup stage must give it to exactly one of them.
    let state = createState(['P1', 'P2', 'P3'], 'fighting');
    state = withFighter(state, 'P1', { x: 340, y: 160, facing: -1 });
    state = withFighter(state, 'P2', { x: 180, y: 160, facing: 1 });
    state = withFighter(state, 'P3', { x: 216, y: 160, facing: -1 });
    state = withObjects(state, [bottle('O1', 198, 160)]);

    const holders = new Set<string>();
    for (let tick = 0; tick < 120; tick++) {
      state = step(state, [neutral('P1'), botInput(state, 'P2', BOT_SEED), botInput(state, 'P3', BOT_SEED)]);
      const held = (state.objects ?? []).filter(object => object.state === 'held');
      expect(held.length, `tick ${tick}`).toBeLessThanOrEqual(1);
      for (const object of held) holders.add(object.holder!);
    }
    expect(holders.size).toBeGreaterThan(0);
  });
});
describe('bot throw conditions', () => {
  it('throws a held bottle with punch at an in-front target inside range and aligned depth', () => {
    const state = atTick(scene(200, 160, 1, 240, 160, [heldBy('O1', 'P2', 200, 160)]), throwTick(BOT_SEED, 'P2'));
    expect(botItemIntent(state, 'P2', BOT_SEED)).toEqual({ action: 'throw', objectId: 'O1' });

    const input = botInput(state, 'P2', BOT_SEED);
    expect(input).toMatchObject({ moveX: 0, moveY: 0, jump: false, punch: true, kick: false, jumpkick: false });
    expect(input).not.toHaveProperty('grab');
  });

  it('throws a racket only when its time is nearly up, with punch and kick together', () => {
    const racket = { ...heldBy('O1', 'P2', 200, 160), kind: 'racket' as const, expiresAt: 900 };
    const base = scene(200, 160, 1, 244, 160, [racket]);
    const early = throwTick(BOT_SEED, 'P2');
    expect(botItemIntent(atTick(base, early), 'P2', BOT_SEED)).toBeNull();
    const late = throwTick(BOT_SEED, 'P2', 900 - ITEM_BLINK_TICKS);
    expect(botItemIntent(atTick(base, late), 'P2', BOT_SEED)).toEqual({ action: 'throw', objectId: 'O1' });
    expect(botInput(atTick(base, late), 'P2', BOT_SEED)).toMatchObject({ punch: true, kick: true, jump: false });
  });

  it('does not throw behind the bot, past the arc, on another depth line or on a non-throw tick', () => {
    const cases: Array<[string, GameState]> = [
      ['behind', scene(200, 160, 1, 160, 160, [heldBy('O1', 'P2', 200, 160)])],
      ['too far', scene(200, 160, 1, 250, 160, [heldBy('O1', 'P2', 200, 160)])],
      ['off depth', scene(200, 160, 1, 240, 190, [heldBy('O1', 'P2', 200, 160)])],
    ];
    for (const [label, base] of cases) {
      const state = atTick(base, throwTick(BOT_SEED, 'P2'));
      expect(botItemIntent(state, 'P2', BOT_SEED), label).toBeNull();
    }

    // Same throwable geometry, but the tick is not on the throw cadence.
    const offCadence = atTick(
      scene(200, 160, 1, 240, 160, [heldBy('O1', 'P2', 200, 160)]),
      throwTick(BOT_SEED, 'P2') + 1,
    );
    expect(botItemIntent(offCadence, 'P2', BOT_SEED)).toBeNull();
    // It does not punch the bottle away early while it waits.
    expect(botInput(offCadence, 'P2', BOT_SEED)).toMatchObject({ punch: false, kick: false, jump: false });
  });

  it('does not throw while attacking, airborne, stunned, knocked out or without a target', () => {
    const base = scene(200, 160, 1, 240, 160, [heldBy('O1', 'P2', 200, 160)]);
    const tick = throwTick(BOT_SEED, 'P2');
    for (const [label, patch] of [
      ['attacking', { attackMove: 'kick', attackFrames: 5 }],
      ['airborne', { z: 12, vz: 2 }],
      ['stunned', { hitstun: 1 }],
      ['knocked out', { koTimer: 1 }],
      ['eliminated', { eliminated: true }],
    ] as Array<[string, Partial<Fighter>]>) {
      expect(botItemIntent(atTick(withFighter(base, 'P2', patch), tick), 'P2', BOT_SEED), label).toBeNull();
    }
    const noTarget = atTick(withFighter(base, 'P1', { eliminated: true }), tick);
    expect(botItemIntent(noTarget, 'P2', BOT_SEED)).toBeNull();
  });
});

describe('bot item bounds', () => {
  it('gives each bot exactly one throw decision tick per cadence, spread over the roster', () => {
    for (let seed = 0; seed < 25; seed++) {
      for (const id of BOT_IDS) {
        const throws = Array.from({ length: BOT_TUNING.throwDecisionPeriod }, (_, tick) => tick)
          .filter(tick => isThrowDecisionTick(seed, id, tick));
        expect(throws).toHaveLength(1);
        expect(isThrowDecisionTick(seed, id, throws[0] + BOT_TUNING.throwDecisionPeriod)).toBe(true);
        expect(isThrowDecisionTick(seed, id, throws[0] + 1)).toBe(false);
      }
    }
    expect(new Set(BOT_IDS.map(id => throwTick(BOT_SEED, id))).size).toBeGreaterThan(1);
  });
});

interface ItemFixtureRun {
  mode: ModeId;
  ticks: number;
  phase: GameState['phase'];
  state: GameState;
  events: GameEvent[];
  pickups: number;
  throws: number;
  thrownHits: number;
  totalHits: number;
  punches: number;
  kicks: number;
  jumpkicks: number;
  eventCount: number;
  objectsLeft: number;
  holders: string[];
  throwsByBot: Record<string, number>;
  pickupsByBot: Record<string, number>;
}

/**
 * Runs one fixed eight-bot match and counts item actions from the simulation's
 * own transitions, not from the bot inputs alone. A held object that becomes
 * airborne or disappears was thrown; a ground object that becomes held was
 * picked up. This also counts a point-blank throw that breaks in the same tick.
 */
function runEightBotFixture(mode: ModeId, limit: number, seed = BOT_SEED): ItemFixtureRun {
  // Events off: these fixtures record bot habits; the station's train has its own tests.
  let state = createState(BOT_IDS, 'countdown', { mode, hazards: false });
  const events: GameEvent[] = [];
  let pickups = 0;
  let throws = 0;
  let totalHits = 0;
  let punches = 0;
  let kicks = 0;
  let jumpkicks = 0;
  let bottleHits = 0;
  const throwsByBot: Record<string, number> = {};
  const pickupsByBot: Record<string, number> = {};
  let ticks = 0;
  while (state.phase !== 'results' && ticks < limit) {
    const inputs = BOT_IDS.map(id => botInput(state, id, seed));
    const before = new Map<string, SimObject>((state.objects ?? []).map(object => [object.id, { ...object }]));
    state = step(state, inputs);
    const after = new Map<string, SimObject>((state.objects ?? []).map(object => [object.id, { ...object }]));
    for (const [id, object] of before) {
      if (object.state !== 'held' || !object.holder) continue;
      const next = after.get(id);
      // An item whose time ran out in the hand was not thrown.
      if (!next && object.expiresAt !== undefined && object.expiresAt <= state.tick) continue;
      if (!next || next.state === 'airborne') {
        throws++;
        throwsByBot[object.holder] = (throwsByBot[object.holder] ?? 0) + 1;
      }
    }
    for (const [id, object] of after) {
      if (object.state !== 'held' || !object.holder) continue;
      const previous = before.get(id);
      if (!previous || previous.state === 'ground') {
        pickups++;
        pickupsByBot[object.holder] = (pickupsByBot[object.holder] ?? 0) + 1;
      }
    }
    for (const event of state.events) {
      if (event.type !== 'HitLanded') continue;
      totalHits++;
      // A standing throw reports the same move; the grip is still recovering then.
      if (event.move === 'throw' && !state.fighters.find(f => f.id === event.attacker)?.grabFrames) bottleHits++;
      if (event.move === 'punch') punches++;
      if (event.move === 'kick') kicks++;
      if (event.move === 'jumpkick') jumpkicks++;
    }
    events.push(...state.events);
    ticks++;
  }
  return {
    mode,
    ticks,
    phase: state.phase,
    state,
    events,
    pickups,
    throws,
    thrownHits: bottleHits,
    totalHits,
    punches,
    kicks,
    jumpkicks,
    eventCount: events.length,
    objectsLeft: state.objects?.length ?? 0,
    holders: (state.objects ?? []).filter(object => object.state === 'held').map(object => object.holder!),
    throwsByBot,
    pickupsByBot,
  };
}

describe('M12 bot item fixtures', () => {
  it('records the one-minute Score Brawl item usage and preserves the melee hit stream', () => {
    const run = runEightBotFixture('score-brawl', 3660);
    // Total hits stay close to the 325 of this fixture with a pickup button, so
    // walking over items did not replace fighting with item play. There are more
    // pickups than items: a knockdown drops an item and someone takes it again.
    // Standing throws are not counted as item hits.
    // Item rules (2026-12-24) re-pin. Before: 8 pickups, 3 throws, 3 thrown
    // hits, 325 hits (125/144/33), 397 events, 3 objects left, throws by P1, P2
    // and P5.
    // Stage items (2026-12-24) re-pin: a racket lies on the station from the
    // start. Before: 18 pickups, 3 throws, 2 thrown hits, 323 hits (113/132/45),
    // 400 events, throws by P2, P3 and P5.
    expect(run.phase).toBe('fighting');
    // Lively bots re-pin. Before: 19 pickups, 5 throws, 5 thrown hits, 334 hits
    // (100/165/27), 412 events. They move more and hit less often.
    // Fetching bots dodge too: was 17 pickups, 5 throws, 5 thrown hits, 234 hits
    // (63/76/61), 293 events.
    // More items (N5): the station also spawns an umbrella. Before: 22 pickups,
    // 2 throws, 2 thrown hits, 236 hits (55/89/51), 296 events, no holders,
    // throws by P1 and P2.
    expect(run.pickups).toBe(22);
    expect(run.throws).toBe(3);
    expect(run.thrownHits).toBe(2);
    expect(run.totalHits).toBe(235);
    expect(run.punches).toBe(69);
    expect(run.kicks).toBe(75);
    expect(run.jumpkicks).toBe(57);
    expect(run.eventCount).toBe(293);
    expect(run.holders).toEqual(['P7', 'P8']);
    expect(run.objectsLeft).toBe(2);
    expect(run.throwsByBot).toEqual({ P2: 2, P8: 1 });
    for (const id of BOT_IDS) {
      expect(run.throwsByBot[id] ?? 0, id).toBeLessThanOrEqual(run.pickupsByBot[id] ?? 0);
    }
  });

  it('records the short last-man-standing fixture', () => {
    const run = runEightBotFixture('last-man-standing', COUNTDOWN_TICKS + MATCH_TICKS + 10);
    // Item rules (2026-12-24) re-pin. Before: 1272 ticks, no pickups, 67 hits,
    // 76 events.
    // Stage items re-pin. Before: 1215 ticks, 1 pickup, 65 hits, 74 events.
    // Lively bots re-pin. Before: 721 ticks, 2 pickups, no throws, 58 hits, 67
    // events.
    expect(run.ticks).toBe(954);
    expect(run.phase).toBe('results');
    expect(run.pickups).toBe(6);
    expect(run.throws).toBe(1);
    expect(run.thrownHits).toBe(1);
    expect(run.totalHits).toBe(58);
    expect(run.eventCount).toBe(67);
    expect(run.holders).toEqual([]);
  });

  it('replays the same item match from the same seed and changes it with another seed', () => {
    const first = runEightBotFixture('score-brawl', 3660);
    const second = runEightBotFixture('score-brawl', 3660);
    expect(second.state).toEqual(first.state);
    expect(second.events).toEqual(first.events);
    expect(hash(second.state)).toBe(hash(first.state));
    expect(hash(second.events)).toBe(hash(first.events));

    const other = runEightBotFixture('score-brawl', 3660, BOT_SEED + 1);
    expect(hash(other.events)).not.toBe(hash(first.events));
  });
});
