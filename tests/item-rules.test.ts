import { describe, expect, it } from 'vitest';
import {
  HITSTUN_TICKS, KNOCKDOWN_TICKS, MOVES, OBJECT_SPAWN_TABLE, createState, step, type MatchSetup,
} from '../src/game/simulation/step';
import {
  ITEM_BLINK_TICKS, ITEM_DROP_BLOCK_TICKS, ITEM_GROUND_TICKS, ITEM_LIFETIME_TICKS, ITEM_REACH_X, ITEM_REACH_Y,
  ITEM_RULES, SWING_HITSTUN_TICKS,
} from '../src/game/simulation/items';
import { GUARD_TICKS, isGuarding } from '../src/game/simulation/closeCombat';
import { ARENA_RULE_IDS, arenaRules } from '../src/game/simulation/arenas';
import { decodeStateSnapshot, encodeStateSnapshot, parseStateSnapshot } from '../src/game/protocol/stateSnapshot';
import { botInput, botInputs } from '../src/game/input/botPolicy';
import { KEYBOARD_BINDINGS, KeyboardMappingStore, keyboardPlayerInput } from '../src/game/input/keyboardMapping';
import { GAMEPAD_BUTTONS, gamepadPlayerInput } from '../src/game/input/gamepadMapping';
import { knockdownProgress, knockdownTag } from '../src/game/presentation/knockdownPose';
import { itemTransitions, rememberItems } from '../src/game/presentation/itemTransitions';
import { itemShown } from '../src/game/presentation/objectPresentation';
import { cueForGameEvent } from '../src/game/presentation/audio/cueBridge';
import type { ArenaId, Fighter, GameState, ModeId, ObjectKind, PlayerInput, SimObject } from '../src/game/simulation/types';

const neutral = (playerId: string): PlayerInput => ({ playerId, moveX: 0, moveY: 0, jump: false });
const press = (playerId: string, buttons: Partial<PlayerInput>): PlayerInput => ({ ...neutral(playerId), ...buttons });
const punch = (id = 'P1') => press(id, { punch: true });
const throwChord = (id = 'P1') => press(id, { punch: true, kick: true });
const guard = (id = 'P1') => press(id, { punch: true, jump: true });
const fighter = (state: GameState, id: string): Fighter => state.fighters.find(f => f.id === id)!;
const patch = (state: GameState, id: string, changes: Partial<Fighter>): GameState => ({
  ...state, fighters: state.fighters.map(f => f.id === id ? { ...f, ...changes } : f),
});
const item = (kind: ObjectKind, over: Partial<SimObject> = {}): SimObject =>
  ({ id: 'O1', kind, x: 100, y: 150, z: 0, state: 'ground', ...over });
const held = (kind: ObjectKind, over: Partial<SimObject> = {}): SimObject =>
  item(kind, { z: 12, state: 'held', holder: 'P1', expiresAt: ITEM_LIFETIME_TICKS, ...over });

/** P1 at x=100 facing right, P2 far away, facing P1. */
function scene(objects: SimObject[] = [], setup: MatchSetup = {}, ids = ['P1', 'P2']): GameState {
  let state = createState(ids, 'fighting', setup);
  ids.forEach((id, index) => { state = patch(state, id, { x: 100 + index * 120, y: 150, facing: 1 }); });
  state = patch(state, 'P2', { facing: -1 });
  return objects.length ? { ...state, objects } : state;
}
/** The same with P2 standing right in front. */
const close = (objects: SimObject[] = []) => patch(scene(objects), 'P2', { x: 118 });

function run(state: GameState, ticks: number, inputs: PlayerInput[] = []): GameState {
  let next = state;
  for (let tick = 0; tick < ticks; tick++) next = step(next, inputs);
  return next;
}
const only = (state: GameState): SimObject | undefined => state.objects?.[0];

describe('item data', () => {
  it('keeps every value as data', () => {
    expect([ITEM_LIFETIME_TICKS, ITEM_BLINK_TICKS, ITEM_GROUND_TICKS, ITEM_DROP_BLOCK_TICKS, ITEM_REACH_X, ITEM_REACH_Y])
      .toEqual([900, 180, 1800, 150, 14, 10]);
    // The other items' values are pinned in `more-items.test.ts`.
    expect(ITEM_RULES.bottle).toMatchObject({ use: 'toss', move: 'toss', throwDamage: 20, throwPoints: 200 });
    expect(ITEM_RULES.racket).toMatchObject({ use: 'swing', move: 'swing', throwDamage: 14, throwPoints: 140 });
    expect(MOVES.swing).toEqual({ startup: 8, active: 5, recovery: 20, damage: 16, points: 160, reach: 48, depth: 18, height: 24 });
    expect(MOVES.toss).toMatchObject({ startup: 6, damage: 0, reach: 0 });
    expect(SWING_HITSTUN_TICKS).toBe(20);
  });
});

describe('automatic pickup', () => {
  it('picks up an item by walking over it, with no button', () => {
    let state = scene([item('racket', { x: 130 })]);
    for (let tick = 0; tick < 30 && only(state)!.state === 'ground'; tick++) state = step(state, [press('P1', { moveX: 1 })]);
    expect(only(state)).toMatchObject({ state: 'held', holder: 'P1' });
    expect(fighter(state, 'P1').x).toBeGreaterThanOrEqual(130 - ITEM_REACH_X);
  });

  it.each([[ITEM_REACH_X, 0, true], [-ITEM_REACH_X, 0, true], [ITEM_REACH_X + 1, 0, false], [0, ITEM_REACH_Y, true], [0, ITEM_REACH_Y + 1, false]])(
    'reaches %i px sideways and %i px in depth: %s', (dx, dy, picked) => {
      const state = step(scene([item('bottle', { x: 100 + dx, y: 150 + dy })]), []);
      expect(only(state)!.state).toBe(picked ? 'held' : 'ground');
    });

  it.each<[string, Partial<Fighter>]>([
    ['knocked down', { downTicks: 40 }], ['in the air', { z: 20, vz: 1 }], ['stunned', { hitstun: 6 }],
    ['attacking', { attackMove: 'kick', attackFrames: 20, attackCooldown: 20 }], ['guarding', { guardFrames: GUARD_TICKS }],
    ['knocked out', { health: 0, koTimer: 100 }],
  ])('not while %s', (_, changes) => {
    const state = step(patch(scene([item('racket')]), 'P1', changes), []);
    expect(only(state)!.state).toBe('ground');
  });

  it('carries only one item, and the lower id wins a tie', () => {
    const two = [item('racket'), item('bottle', { id: 'O2' })];
    const state = step(scene(two), []);
    expect(state.objects!.filter(o => o.holder === 'P1').map(o => o.id)).toEqual(['O1']);
    const tie = step(patch(scene([item('racket')]), 'P2', { x: 100 }), []);
    expect(only(tie)!.holder).toBe('P1');
  });

  it('ignores the old grab button', () => {
    let state = step(scene([held('bottle')]), [press('P1', { grab: true })]);
    state = run(state, 30, [press('P1', { grab: true })]);
    expect(only(state)).toMatchObject({ state: 'held', holder: 'P1' });
    expect(fighter(state, 'P1').previousButtons).toEqual([]);
  });

  it('is gone from the controls, and an old saved mapping still loads', () => {
    expect(KEYBOARD_BINDINGS).not.toContain('grab');
    expect(keyboardPlayerInput('P1', () => true).grab).toBeUndefined();
    expect(GAMEPAD_BUTTONS).not.toHaveProperty('grab');
    expect(gamepadPlayerInput('P1', { axes: [0, 0], buttons: Array(17).fill({ pressed: true }) }).grab).toBeUndefined();
    const saved = JSON.stringify({ version: 1, overrides: { P1: { punch: 'KeyY', grab: 'KeyZ' } } });
    const store = new KeyboardMappingStore({ getItem: () => saved, setItem: () => {}, removeItem: () => {} });
    expect(store.layoutFor('P1').punch).toBe('KeyY');
  });
});

describe('using an item', () => {
  it('swings the racket with punch: a strong stagger and no knockdown', () => {
    let state = step(close([held('racket')]), [punch()]);
    expect(fighter(state, 'P1').attackMove).toBe('swing');
    state = run(state, MOVES.swing.startup);
    expect(fighter(state, 'P2')).toMatchObject({ health: 100 - MOVES.swing.damage, hitstun: SWING_HITSTUN_TICKS });
    expect(SWING_HITSTUN_TICKS).toBeGreaterThan(2 * HITSTUN_TICKS);
    expect(fighter(state, 'P2').downTicks).toBeUndefined();
    expect(state.events).toMatchObject([{ type: 'HitLanded', attacker: 'P1', target: 'P2', move: 'swing' }]);
    expect(fighter(state, 'P1').score).toBe(MOVES.swing.points);
    expect(only(state)).toMatchObject({ state: 'held', holder: 'P1' });
  });

  it('cannot keep a target stunned forever by swinging again', () => {
    let state = close([held('racket')]);
    let free = 0;
    for (let tick = 0; tick < 100; tick++) {
      state = step(state, [tick % 2 ? neutral('P1') : punch()]);
      // Follow the pushed target so every swing lands.
      state = patch(state, 'P1', { x: fighter(state, 'P2').x - 30 });
      if (!fighter(state, 'P2').hitstun) free++;
    }
    expect(fighter(state, 'P2').hitsReceived).toBeGreaterThan(1);
    expect(free).toBeGreaterThan(10);
  });

  it('keeps the kick and the jump as they are', () => {
    expect(fighter(step(scene([held('racket')]), [press('P1', { kick: true })]), 'P1').attackMove).toBe('kick');
    expect(fighter(step(scene([held('racket')]), [press('P1', { jump: true })]), 'P1').vz).toBeGreaterThan(0);
  });

  it('a guard stops the swing with only a push', () => {
    let state = step(close([held('racket')]), [punch(), guard('P2')]);
    state = run(state, MOVES.swing.startup);
    expect(fighter(state, 'P2')).toMatchObject({ health: 100, hitstun: 0 });
    expect(fighter(state, 'P2').x).toBeGreaterThan(118);
  });

  it('throws the bottle with punch, after a short wind-up', () => {
    let state = step(scene([held('bottle')]), [punch()]);
    expect(fighter(state, 'P1').attackMove).toBe('toss');
    state = run(state, MOVES.toss.startup - 1);
    expect(only(state)!.state).toBe('held');
    state = step(state, []);
    expect(only(state)).toMatchObject({ state: 'airborne', holder: 'P1', vx: 3 });
  });

  it.each<[ObjectKind]>([['bottle'], ['racket']])('throws the %s with punch and kick, never the opponent in reach', kind => {
    let state = step(close([held(kind)]), [throwChord()]);
    expect(fighter(state, 'P1')).toMatchObject({ attackMove: 'toss' });
    expect(fighter(state, 'P1').grabFrames).toBeUndefined();
    state = run(state, 40);
    expect(fighter(state, 'P2')).toMatchObject({ health: 100 - ITEM_RULES[kind].throwDamage });
    expect(fighter(state, 'P2').downTicks).toBeGreaterThan(0);
    expect(fighter(state, 'P1').score).toBe(ITEM_RULES[kind].throwPoints);
    expect(state.objects).toBeUndefined();
  });

  it.each([['punch', 'kick'], ['kick', 'punch']] as const)('takes back a %s when %s follows', (first, second) => {
    let state = step(scene([held('racket')]), [press('P1', { [first]: true })]);
    state = step(state, [press('P1', { [first]: true, [second]: true })]);
    expect(fighter(state, 'P1').attackMove).toBe('toss');
    state = run(state, MOVES.toss.startup);
    expect(only(state)!.state).toBe('airborne');
  });

  it.each<[ObjectKind]>([['bottle'], ['racket']])('keeps the %s when the punch turns into a guard', kind => {
    let state = step(scene([held(kind)]), [punch()]);
    state = run(state, 2, [punch()]);
    state = step(state, [guard()]);
    expect(isGuarding(fighter(state, 'P1'))).toBe(true);
    expect(fighter(state, 'P1').attackMove).toBeNull();
    state = run(state, 20);
    expect(only(state)).toMatchObject({ state: 'held', holder: 'P1' });
  });

  it('a hit interrupts the throw wind-up and the item stays in hand', () => {
    let state = patch(close([held('bottle')]), 'P2', {
      attackMove: 'punch', attackFrames: MOVES.punch.active + MOVES.punch.recovery - 2, attackCooldown: 10,
    });
    state = step(state, [punch()]);
    expect(fighter(state, 'P1')).toMatchObject({ health: 90, attackMove: null });
    state = run(state, 30);
    expect(only(state)).toMatchObject({ state: 'held', holder: 'P1' });
  });

  it('free hands still throw the standing opponent (slice 3)', () => {
    expect(fighter(step(close(), [throwChord()]), 'P1').grabTarget).toBe('P2');
  });
});

describe('dropping', () => {
  const knockedDown = () => {
    let state = patch(close([held('racket')]), 'P2', {
      attackMove: 'jumpkick', attackFrames: MOVES.jumpkick.active + MOVES.jumpkick.recovery, attackCooldown: 25,
    });
    state = step(state, []);
    expect(fighter(state, 'P1').downTicks).toBe(KNOCKDOWN_TICKS);
    return state;
  };

  it('a knockdown drops the item and the dropper cannot take it straight back', () => {
    let state = patch(knockedDown(), 'P2', { x: 300 });
    expect(only(state)).toMatchObject({ state: 'ground', blockedFor: 'P1', blockedUntil: state.tick + ITEM_DROP_BLOCK_TICKS });
    const until = only(state)!.blockedUntil!;
    while (state.tick < until - 1) state = step(state, []);
    expect(only(state)!.state).toBe('ground');
    state = step(state, []);
    expect(only(state)).toMatchObject({ state: 'held', holder: 'P1' });
    expect(only(state)!.blockedFor).toBeUndefined();
  });

  it('another fighter may take it at once', () => {
    let state = knockedDown();
    state = step(patch(state, 'P2', { x: only(state)!.x, attackMove: null, attackFrames: 0, hitstun: 0 }), []);
    for (let tick = 0; tick < 5 && only(state)!.state === 'ground'; tick++) state = step(state, []);
    expect(only(state)).toMatchObject({ state: 'held', holder: 'P2', expiresAt: ITEM_LIFETIME_TICKS });
  });
});

describe('lifetime', () => {
  it('starts at the first pickup and is not reset by later ones', () => {
    let state = step(scene([item('racket')]), []);
    const expiresAt = only(state)!.expiresAt!;
    expect(expiresAt).toBe(state.tick + ITEM_LIFETIME_TICKS);
    state = step(patch(state, 'P1', { downTicks: 10 }), []);
    expect(only(state)).toMatchObject({ state: 'ground', expiresAt });
    state = run(state, ITEM_DROP_BLOCK_TICKS);
    expect(only(state)).toMatchObject({ state: 'held', expiresAt });
    // Later spawns lie elsewhere; only the first item is followed.
    const first = (s: GameState) => s.objects?.find(o => o.id === 'O1');
    while (state.tick < expiresAt - 1) state = step(state, []);
    expect(first(state)).toBeDefined();
    expect(first(step(state, []))).toBeUndefined();
  });

  it('runs out on the floor too, also during hit stop', () => {
    const state = step({ ...scene([item('bottle', { x: 300, expiresAt: 5 })]), tick: 4, hitStopTicks: 3 }, []);
    expect(state.objects).toBeUndefined();
  });

  it('never cancels a committed swing: the hit lands, then the racket goes', () => {
    let state = step(close([held('racket', { expiresAt: 3 })]), [punch()]);
    for (let tick = 0; tick < 200 && fighter(state, 'P1').attackMove === 'swing'; tick++) {
      expect(only(state)).toMatchObject({ state: 'held', holder: 'P1' });
      state = step(state, []);
    }
    expect(fighter(state, 'P2').health).toBe(100 - MOVES.swing.damage);
    expect(step(state, []).objects).toBeUndefined();
  });

  it('lets a thrown item finish its flight', () => {
    let state = step(scene([held('bottle', { expiresAt: 3 })]), [punch()]);
    state = run(state, MOVES.toss.startup + 3);
    expect(only(state)!.state).toBe('airborne');
  });

  it('clears an item nobody ever picked up', () => {
    let state = scene([item('bottle', { x: 300, y: 130, spawnTick: 0 })]);
    state = run(state, ITEM_GROUND_TICKS - 1);
    expect(state.objects!.some(o => o.id === 'O1')).toBe(true);
    expect(step(state, []).objects!.some(o => o.id === 'O1')).toBe(false);
  });
});

describe('arenas and modes', () => {
  it.each([...ARENA_RULE_IDS])('spawns the arena data of %s in its order', id => {
    const kinds = arenaRules(id === 'station' ? undefined : id as ArenaId).items;
    // Something to strike with and something to throw everywhere.
    expect(new Set(kinds.map(kind => ITEM_RULES[kind].use))).toEqual(new Set(['swing', 'toss']));
    let state = createState(['P1', 'P2'], 'fighting', id === 'station' ? {} : { arena: id as ArenaId });
    state = patch(patch(state, 'P1', { x: 20, y: 130 }), 'P2', { x: 360, y: 130 });
    const seen: ObjectKind[] = [];
    for (let index = 0; index < 3; index++) {
      state = run(state, OBJECT_SPAWN_TABLE.intervalTicks - (state.tick % OBJECT_SPAWN_TABLE.intervalTicks));
      seen.push(state.objects!.at(-1)!.kind);
    }
    expect(seen).toEqual([0, 1, 2].map(i => kinds[i % kinds.length]));
  });

  const modes: (ModeId | undefined)[] = [undefined, 'last-man-standing', 'deathmatch', 'wave'];
  it.each(modes)('picks up and swings in mode %s', mode => {
    let state = createState({
      ids: ['P1', 'E1'], phase: 'fighting', ...(mode ? { mode } : {}),
      ...(mode === 'wave' ? { teams: { P1: 'players' as const, E1: 'enemies' as const } } : {}),
    });
    state = patch(patch(state, 'P1', { x: 180, y: 150, facing: 1 }), 'E1', { x: 210, y: 150 });
    state = step({ ...state, objects: [item('racket', { x: 180 })] }, []);
    expect(only(state)!.holder).toBe('P1');
    state = run(step(state, [punch()]), MOVES.swing.startup);
    expect(fighter(state, 'E1').health).toBe(100 - MOVES.swing.damage);
  });
});

describe('snapshots', () => {
  it('round-trips pickup, swing, drop and throw byte for byte', () => {
    let state = close([item('racket', { spawnTick: 0 })]);
    for (let tick = 0; tick < 200; tick++) {
      const bytes = encodeStateSnapshot({ version: 1, state });
      expect(encodeStateSnapshot(decodeStateSnapshot(bytes))).toEqual(bytes);
      const inputs = tick === 2 ? [punch()] : tick === 60 ? [guard()] : tick === 70 ? [throwChord()] : [];
      state = step(tick === 50 ? patch(state, 'P1', { downTicks: 5 }) : state, inputs);
    }
  });

  it('accepts the new fields and rejects impossible ones', () => {
    const base = { ...scene(), tick: 100 };
    const parse = (changes: object) => parseStateSnapshot({ version: 1, state: { ...base, objects: [{ ...item('racket'), ...changes }] } });
    expect(() => parse({ expiresAt: 100 + ITEM_LIFETIME_TICKS, blockedFor: 'P2', blockedUntil: 100 + ITEM_DROP_BLOCK_TICKS })).not.toThrow();
    for (const bad of [
      { kind: 'sofa' }, { expiresAt: 101 + ITEM_LIFETIME_TICKS }, { expiresAt: -1 }, { expiresAt: 1.5 },
      { blockedFor: 'P2' }, { blockedUntil: 110 }, { blockedFor: 'P9', blockedUntil: 110 },
      { blockedFor: 'P2', blockedUntil: 101 + ITEM_DROP_BLOCK_TICKS },
    ]) expect(() => parse(bad), JSON.stringify(bad)).toThrow();
  });
});

describe('bots', () => {
  const lone = (objects: SimObject[], x = 250) => patch(scene(objects), 'P2', { x });
  const drive = (state: GameState, ticks: number, seed = 7) => {
    const states = [state];
    for (let tick = 0; tick < ticks; tick++) states.push(step(states.at(-1)!, [botInput(states.at(-1)!, 'P1', seed)]));
    return states;
  };

  it('fetch a nearby item and swing the racket at the opponent', () => {
    const states = drive(lone([item('racket', { x: 130 })], 190), 200);
    expect(states.some(state => state.objects?.[0]?.holder === 'P1')).toBe(true);
    expect(states.some(state => fighter(state, 'P2').health < 100)).toBe(true);
    expect(states.some(state => fighter(state, 'P1').attackMove === 'swing')).toBe(true);
  });

  it('throw a held bottle at an opponent in range and do not punch it away early', () => {
    const states = drive(lone([held('bottle')], 145), 80);
    const thrown = states.findIndex(state => state.objects?.[0]?.state === 'airborne');
    expect(thrown).toBeGreaterThan(0);
    const far = drive(lone([held('bottle')], 330), 40);
    expect(far.every(state => state.objects?.[0]?.state === 'held')).toBe(true);
  });

  it('use both items in whole bot matches, deterministically', () => {
    const used = new Set<string>();
    const ids = ['P1', 'P2', 'P3', 'P4'];
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      let state = createState(ids, 'fighting');
      let again = createState(ids, 'fighting');
      for (let tick = 0; tick < 3600 && state.phase === 'fighting'; tick++) {
        state = step(state, botInputs(state, ids, seed));
        again = step(again, botInputs(again, ids, seed));
        for (const f of state.fighters) if (f.attackMove === 'swing' || f.attackMove === 'toss') used.add(f.attackMove);
      }
      expect(state).toEqual(again);
    }
    expect([...used].sort()).toEqual(['swing', 'toss']);
  });
});

describe('presentation', () => {
  it('names the swing and the throw wind-up from the state', () => {
    let state = step(scene([held('racket')]), [punch()]);
    expect(knockdownTag(fighter(state, 'P1'))).toBe('swing');
    const progress = [knockdownProgress(fighter(state, 'P1'))];
    for (let tick = 0; tick < 100 && fighter(state, 'P1').attackMove === 'swing'; tick++) {
      state = step(state, []);
      if (fighter(state, 'P1').attackMove) progress.push(knockdownProgress(fighter(state, 'P1')));
    }
    expect(progress).toEqual([...progress].sort((a, b) => a - b));
    // The frame with the racket out front starts with the first active tick.
    expect(progress[MOVES.swing.startup]).toBeCloseTo(0.5, 5);
    expect(progress[MOVES.swing.startup - 1]).toBeLessThan(0.5);
    expect(progress.at(-1)).toBeLessThan(1);
    expect(knockdownTag(fighter(step(scene([held('bottle')]), [punch()]), 'P1'))).toBe('throw');
  });

  it('blinks faster during the last three seconds', () => {
    const object = held('racket', { expiresAt: 1000 });
    const changes = (from: number, to: number) => {
      let count = 0;
      for (let tick = from + 1; tick < to; tick++) if (itemShown(object, tick) !== itemShown(object, tick - 1)) count++;
      return count;
    };
    expect(changes(0, 1000 - ITEM_BLINK_TICKS)).toBe(0);
    const [first, second, last] = [changes(820, 880), changes(880, 940), changes(940, 1000)];
    expect(first).toBeGreaterThan(0);
    expect(second).toBeGreaterThan(first);
    expect(last).toBeGreaterThan(second);
    // Uncollected items warn the same way.
    const ground = item('bottle', { spawnTick: 0 });
    expect(itemShown(ground, 0)).toBe(true);
    expect([...Array(60)].some((_, i) => !itemShown(ground, ITEM_GROUND_TICKS - 60 + i))).toBe(true);
    // An item in flight never blinks.
    expect([...Array(60)].every((_, i) => itemShown(item('bottle', { state: 'airborne', expiresAt: 60 }), i))).toBe(true);
  });

  it('lets an item run out without a break effect', () => {
    const state = { ...scene([held('racket', { expiresAt: 100 })]), tick: 99 };
    expect(itemTransitions(rememberItems(state), { ...state, tick: 100, objects: undefined }).map(event => event.type))
      .toEqual(['expire']);
  });

  it('gives a racket swing its own sound', () => {
    expect(cueForGameEvent({ tick: 1, type: 'HitLanded', move: 'swing' })).toBe('racket-hit');
  });
});
