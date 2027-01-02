import { describe, expect, it } from 'vitest';
import {
  ARENA_BOUNDS, COUNTDOWN_TICKS, OBJECT_SPAWN_TABLE, createState, step,
} from '../src/game/simulation/step';
import { ITEM_GROUND_TICKS, ITEM_REACH_X, ITEM_REACH_Y } from '../src/game/simulation/items';
import { ARENA_RULE_IDS, ARENA_RULES, validateArenaRules, type ArenaRuleId } from '../src/game/simulation/arenas';
import { zoneRangeAt } from '../src/game/simulation/zone';
import { decodeStateSnapshot, encodeStateSnapshot } from '../src/game/protocol/stateSnapshot';
import { itemTransitions, rememberItems } from '../src/game/presentation/itemTransitions';
import { CueBridge, cueForGameEvent, type AudioCue } from '../src/game/presentation/audio/cueBridge';
import type { ArenaId, GameState, ModeId, SimObject } from '../src/game/simulation/types';

const ALL = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8'];
const MODES: readonly ModeId[] = ['score-brawl', 'last-man-standing', 'deathmatch', 'wave'];
const arenaSetup = (arena: ArenaRuleId) => arena === 'station' ? {} : { arena: arena as ArenaId };

function countdown(arena: ArenaRuleId = 'station', ids = ['P1', 'P2'], mode: ModeId = 'score-brawl'): GameState {
  const teams = Object.fromEntries(ids.map((id, i) => [id, i === 0 ? 'players' : 'enemies'] as const));
  return createState({ ids, phase: 'countdown', mode, ...arenaSetup(arena), ...(mode === 'wave' ? { teams } : {}) });
}

function run(state: GameState, ticks: number): GameState {
  let next = state;
  for (let tick = 0; tick < ticks; tick++) next = step(next, []);
  return next;
}

const fighting = (arena?: ArenaRuleId) => run(countdown(arena), COUNTDOWN_TICKS);
const places = (objects: readonly SimObject[] | undefined) => (objects ?? []).map(({ kind, x, y }) => ({ kind, x, y }));

describe('arena item data', () => {
  it('gives every arena its own spawn points and stage items', () => {
    expect(Object.fromEntries(ARENA_RULE_IDS.map(id => [id, ARENA_RULES[id].stageItems]))).toEqual({
      station: [{ kind: 'racket', x: 192, y: 166 }],
      mesku: [{ kind: 'bottle', x: 128, y: 166 }, { kind: 'bottle', x: 256, y: 166 }],
      kkauppa: [{ kind: 'crate', x: 192, y: 166 }],
      tyovaentalo: [{ kind: 'chair', x: 192, y: 166 }],
      sokeritehdas: [{ kind: 'crate', x: 192, y: 170 }],
      koulu: [{ kind: 'racket', x: 150, y: 132 }, { kind: 'chair', x: 234, y: 132 }],
    });
    expect(Object.fromEntries(ARENA_RULE_IDS.map(id => [id, ARENA_RULES[id].spawnPoints]))).toEqual({
      // The points every arena used before.
      station: [{ x: 110, y: 190 }, { x: 274, y: 138 }, { x: 192, y: 176 }],
      mesku: [{ x: 120, y: 140 }, { x: 264, y: 188 }, { x: 192, y: 138 }],
      kkauppa: [{ x: 120, y: 188 }, { x: 264, y: 188 }, { x: 192, y: 196 }],
      tyovaentalo: [{ x: 110, y: 190 }, { x: 274, y: 138 }, { x: 192, y: 176 }],
      sokeritehdas: [{ x: 110, y: 190 }, { x: 274, y: 160 }, { x: 192, y: 196 }],
      koulu: [{ x: 110, y: 196 }, { x: 274, y: 144 }, { x: 192, y: 150 }],
    });
  });

  it('keeps every place on the floor, out of the shelf hazard, and leaves a slot for spawning', () => {
    for (const id of ARENA_RULE_IDS) {
      const { spawnPoints, stageItems, hazard } = ARENA_RULES[id];
      // The other events come and go; an item may lie in their lane, but never every item.
      if (hazard) expect([...spawnPoints, ...stageItems].some(({ y }) => y > hazard.band.maxY || y < hazard.band.minY), id).toBe(true);
      expect(stageItems.length, id).toBeLessThan(OBJECT_SPAWN_TABLE.maxUnbroken);
      for (const { x, y } of [...spawnPoints, ...stageItems]) {
        expect(x, id).toBeGreaterThanOrEqual(ARENA_BOUNDS.minX);
        expect(x, id).toBeLessThanOrEqual(ARENA_BOUNDS.maxX);
        expect(y, id).toBeGreaterThanOrEqual(ARENA_BOUNDS.minY);
        expect(y, id).toBeLessThanOrEqual(ARENA_BOUNDS.maxY);
        if (hazard && id === 'kkauppa') expect(y > hazard.band.maxY || y < hazard.band.minY, `${id} ${x},${y}`).toBe(true);
      }
    }
    expect(() => validateArenaRules({ ...ARENA_RULES.station, spawnPoints: [] })).toThrow(/spawn point/);
  });

  it('keeps every place inside the safe zone until its fifth stage', () => {
    const safe = zoneRangeAt(3780);
    for (const id of ARENA_RULE_IDS) for (const { x } of [...ARENA_RULES[id].spawnPoints, ...ARENA_RULES[id].stageItems]) {
      expect(x, id).toBeGreaterThanOrEqual(safe.minX);
      expect(x, id).toBeLessThanOrEqual(safe.maxX);
    }
  });

  it('puts no stage item within reach of a fighter at the start', () => {
    for (const arena of ARENA_RULE_IDS) for (const mode of MODES) {
      for (let count = 2; count <= ALL.length; count++) {
        const state = countdown(arena, ALL.slice(0, count), mode);
        for (const fighter of state.fighters) for (const object of state.objects!) {
          const near = Math.abs(object.x - fighter.x) <= ITEM_REACH_X && Math.abs(object.y - fighter.y) <= ITEM_REACH_Y;
          expect(near, `${arena} ${mode} ${count} ${fighter.id}`).toBe(false);
        }
      }
    }
  });
});

describe('items on the stage from the start', () => {
  it('lies there in the countdown, but not in the lobby', () => {
    for (const arena of ARENA_RULE_IDS) {
      const state = countdown(arena);
      expect(places(state.objects), arena).toEqual(ARENA_RULES[arena].stageItems.map(item => ({ ...item })));
      expect(state.objects!.map(object => object.id)).toEqual(ARENA_RULES[arena].stageItems.map((_, i) => `O${i + 1}`));
      expect(state.objects!.every(object => object.state === 'ground' && object.z === 0)).toBe(true);
      expect(createState({ ids: ['P1', 'P2'], phase: 'lobby', ...arenaSetup(arena) }).objects).toBeUndefined();
    }
    // A state built straight into the fight, as tests and benchmarks do, is bare.
    expect(createState(['P1', 'P2'], 'fighting').objects).toBeUndefined();
  });

  it('does not let the ground timer run before the fight starts', () => {
    let state = run(countdown(), COUNTDOWN_TICKS - 1);
    expect(state.phase).toBe('countdown');
    expect(state.objects![0]).not.toHaveProperty('spawnTick');
    state = step(state, []);
    expect(state.phase).toBe('fighting');
    expect(state.objects![0]!.spawnTick).toBe(state.tick);
    const gone = state.tick + ITEM_GROUND_TICKS;
    const first = (s: GameState) => s.objects?.find(object => object.id === 'O1');
    while (state.tick < gone - 1) state = step(state, []);
    expect(first(state)).toBeDefined();
    expect(first(step(state, []))).toBeUndefined();
  });

  it('travels in snapshots and starts the same way every match', () => {
    for (const state of [countdown('mesku'), fighting('mesku')]) {
      expect(decodeStateSnapshot(encodeStateSnapshot({ version: 1, state })).state.objects).toEqual(state.objects);
    }
    expect(countdown('mesku').objects).toEqual(countdown('mesku').objects);
    const later = createState({ ids: ['P1', 'P2'], phase: 'countdown', startTick: 5000 });
    expect(places(later.objects)).toEqual(places(countdown().objects));
    expect(run(later, COUNTDOWN_TICKS).objects![0]!.spawnTick).toBe(5000 + COUNTDOWN_TICKS);
  });

  it('is collected by walking over it once the fight is on', () => {
    let state = countdown();
    state.fighters[0] = { ...state.fighters[0]!, x: 192, y: 166 };
    state = run(state, COUNTDOWN_TICKS - 1);
    expect(state.objects![0]!.state).toBe('ground');
    state = run(state, 2);
    expect(state.objects![0]).toMatchObject({ state: 'held', holder: 'P1', kind: 'racket' });
  });
});

describe('spawn points per arena', () => {
  it('spawns at the arena\'s own points in order', () => {
    for (const arena of ARENA_RULE_IDS) {
      const { spawnPoints, items } = ARENA_RULES[arena];
      let state = fighting(arena);
      // Out of the way of every point.
      state.fighters = state.fighters.map((fighter, i) => ({ ...fighter, x: i ? 360 : 24, y: i ? 124 : 204 }));
      for (let index = 0; index < 4; index++) {
        const at = (index + 1) * OBJECT_SPAWN_TABLE.intervalTicks;
        delete state.objects;
        state = run(state, at - state.tick);
        expect(places(state.objects), `${arena} ${index}`).toEqual([
          { kind: items[index % items.length], ...spawnPoints[index % spawnPoints.length] },
        ]);
      }
    }
  });
});

const item = (over: Partial<SimObject> = {}): SimObject =>
  ({ id: 'O1', kind: 'racket', x: 100, y: 150, z: 0, state: 'ground', ...over });
const observed = (tick: number, objects: SimObject[], patch: Partial<GameState> = {}): GameState =>
  ({ ...createState(['P1', 'P2'], 'fighting'), tick, ...(objects.length ? { objects } : {}), ...patch });
const held = (over: Partial<SimObject> = {}) => item({ state: 'held', holder: 'P1', z: 12, ...over });
const after = (before: GameState, next: GameState) => itemTransitions(rememberItems(before), next);

describe('an item whose time runs out', () => {
  it('is reported where it was, on the floor or in the hand', () => {
    const expired = { type: 'expire', kind: 'racket', x: 100, y: 150, z: 0 };
    expect(after(observed(899, [item({ expiresAt: 900 })]), observed(900, []))).toEqual([expired]);
    expect(after(observed(1799, [item({ spawnTick: 0 })]), observed(1801, []))).toEqual([expired]);
    expect(after(observed(899, [held({ expiresAt: 900 })]), observed(900, []))).toEqual([{ ...expired, z: 12 }]);
    // A swing postpones it; it goes when the swing ends.
    const swinging = observed(930, [held({ expiresAt: 900 })]);
    swinging.fighters[0] = { ...swinging.fighters[0]!, attackMove: 'swing', attackFrames: 2 };
    expect(after(swinging, observed(933, []))).toEqual([{ ...expired, z: 12 }]);
  });

  it('is not reported for a throw, a match change or a removal before the deadline', () => {
    const throwing = observed(899, [held({ expiresAt: 900 })]);
    throwing.fighters[0] = { ...throwing.fighters[0]!, attackMove: 'toss', attackFrames: 15 };
    expect(after(throwing, observed(902, [])).map(event => event.type)).toEqual(['throw', 'break']);
    const flying = item({ state: 'airborne', holder: 'P1', z: 20, vx: 3, vz: 0, expiresAt: 900 });
    expect(after(observed(899, [flying]), observed(902, [])).map(event => event.type)).toEqual(['break']);
    const lying = observed(899, [item({ expiresAt: 900 })]);
    expect(after(lying, observed(0, [], { phase: 'countdown' }))).toEqual([]);
    expect(after(lying, observed(900, [], { phase: 'lobby' }))).toEqual([]);
    expect(after(lying, observed(2000, []))).toEqual([]);
    expect(after(observed(100, [item({ expiresAt: 900 })]), observed(101, []))).toEqual([]);
  });
});

describe('item sounds', () => {
  const hear = (states: GameState[], sparse = false): AudioCue[] => {
    const cues: AudioCue[] = [];
    const bridge = new CueBridge(cue => cues.push(cue), false, sparse);
    bridge.observe(states[0]!);
    cues.length = 0;
    for (const state of states.slice(1)) bridge.observe(state);
    return cues;
  };

  it('plays once when an item runs out', () => {
    const gone = observed(900, []);
    expect(hear([observed(899, [item({ expiresAt: 900 })]), gone, gone])).toEqual(['item-expire']);
    expect(hear([observed(899, [item({ expiresAt: 900 })]), gone], true)).toEqual(['item-expire']);
  });

  it('gives the racket its own sound, for a swing and for a thrown racket', () => {
    expect(cueForGameEvent({ tick: 1, type: 'HitLanded', move: 'swing' })).toBe('racket-hit');
    expect(cueForGameEvent({ tick: 1, type: 'HitLanded', move: 'kick' })).toBe('kick');
    // Online snapshots rarely carry the event; the sound comes from the counters.
    const before = observed(10, []);
    const hit = observed(13, []);
    hit.fighters[0] = { ...hit.fighters[0]!, attackMove: 'swing', attackFrames: 22, hitTargets: ['P2'] };
    hit.fighters[1] = { ...hit.fighters[1]!, hitsReceived: 1 };
    expect(hear([before, hit], true)).toEqual(['racket-hit']);
    for (const [kind, cue] of [['racket', 'racket-hit'], ['bottle', 'item-break']] as const) {
      const flying = item({ kind, state: 'airborne', holder: 'P1', z: 20, vx: 3, vz: 0 });
      expect(hear([observed(10, [flying]), observed(11, [])])).toEqual([cue]);
    }
  });
});
