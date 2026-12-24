import { describe, expect, it } from 'vitest';
import {
  HIT_STOP_TICKS, KNOCKDOWN_TICKS, MOVES, createState, step, type MatchSetup,
} from '../src/game/simulation/step';
import { BODY_THROW_TICKS, GRAB_IMMUNITY_TICKS, GRAB_REACH_X, THROW_CHORD_TICKS } from '../src/game/simulation/bodyThrow';
import {
  GUARD_ACTIVE_TICKS, GUARD_COOLDOWN_TICKS, GUARD_PUSHBACK_PX, GUARD_RECOVERY_TICKS, GUARD_TICKS,
  STANDING_THROW_DAMAGE, STANDING_THROW_POINTS, STANDING_THROW_RECOVERY_TICKS, STANDING_THROW_SPEED_X,
  STANDING_THROW_STARTUP_TICKS, STANDING_THROW_TICKS, isGuarding,
} from '../src/game/simulation/closeCombat';
import { decodeStateSnapshot, encodeStateSnapshot, parseStateSnapshot } from '../src/game/protocol/stateSnapshot';
import { botInput, botInputs } from '../src/game/input/botPolicy';
import { keyboardPlayerInput } from '../src/game/input/keyboardMapping';
import { gamepadPlayerInput } from '../src/game/input/gamepadMapping';
import { knockdownProgress, knockdownTag } from '../src/game/presentation/knockdownPose';
import { CueBridge } from '../src/game/presentation/audio/cueBridge';
import { ARENA_RULE_IDS } from '../src/game/simulation/arenas';
import type { ArenaId, Fighter, GameState, Move, PlayerInput } from '../src/game/simulation/types';

const neutral = (playerId: string): PlayerInput => ({ playerId, moveX: 0, moveY: 0, jump: false });
const press = (playerId: string, buttons: Partial<PlayerInput>): PlayerInput => ({ ...neutral(playerId), ...buttons });
const grab = (playerId = 'P1'): PlayerInput => press(playerId, { punch: true, kick: true });
const guard = (playerId = 'P1'): PlayerInput => press(playerId, { punch: true, jump: true });
const fighter = (state: GameState, id: string): Fighter => state.fighters.find(f => f.id === id)!;
const patch = (state: GameState, id: string, changes: Partial<Fighter>): GameState => ({
  ...state, fighters: state.fighters.map(f => f.id === id ? { ...f, ...changes } : f),
});
/** Mid-strike: the next tick is already past the startup. */
const striking = (move: Move): Partial<Fighter> => {
  const frames = MOVES[move].active + MOVES[move].recovery;
  return { attackMove: move, attackFrames: frames, attackCooldown: frames, hitTargets: [] };
};

/** P1 at x=100 facing right, P2 standing right in front, facing P1. */
function scene(setup: MatchSetup = {}, ids = ['P1', 'P2']): GameState {
  let state = createState(ids, 'fighting', setup);
  ids.forEach((id, index) => { state = patch(state, id, { x: 100 + index * 120, y: 150, facing: 1 }); });
  return patch(state, 'P2', { x: 114, facing: -1 });
}

function run(state: GameState, ticks: number, inputs: PlayerInput[] = []): GameState {
  let next = state;
  for (let tick = 0; tick < ticks; tick++) next = step(next, inputs);
  return next;
}

/** The tick on which the grip closes (hit stop starts on the same tick). */
const connected = (state = scene()): GameState => run(step(state, [grab()]), STANDING_THROW_STARTUP_TICKS);
const landed = (state: GameState, id = 'P2'): GameState => {
  let next = state;
  for (let tick = 0; tick < 200 && fighter(next, id).thrownBy; tick++) next = step(next, []);
  return next;
};
const bottle = (changes: object) => [{ id: 'O1', kind: 'bottle' as const, x: 100, y: 150, z: 20, state: 'airborne' as const, holder: 'P2', vx: 3, vz: 0, ...changes }];

describe('standing throw', () => {
  it('keeps the values as data', () => {
    expect([STANDING_THROW_STARTUP_TICKS, STANDING_THROW_RECOVERY_TICKS, STANDING_THROW_DAMAGE, STANDING_THROW_POINTS, STANDING_THROW_SPEED_X])
      .toEqual([8, 18, 5, 50, 3]);
    expect(STANDING_THROW_TICKS).toBe(26);
    // Strikes can answer it: both ground strikes start faster.
    expect(Math.max(MOVES.punch.startup, MOVES.kick.startup)).toBeLessThan(STANDING_THROW_STARTUP_TICKS);
    // Only a small damage next to any strike.
    expect(STANDING_THROW_DAMAGE).toBeLessThan(MOVES.punch.damage);
  });

  it('starts on punch and kick in front of a standing opponent', () => {
    const state = step(scene(), [grab()]);
    expect(fighter(state, 'P1')).toMatchObject({ grabFrames: STANDING_THROW_TICKS, grabTarget: 'P2', attackMove: null, attackFrames: 0 });
    expect(fighter(state, 'P1').throwFrames).toBeUndefined();
    expect(fighter(state, 'P2')).toMatchObject({ health: 100, x: 114 });
  });

  it.each([['punch', 'kick'], ['kick', 'punch']] as const)('buffers %s followed by %s', (first, second) => {
    for (let gap = 1; gap <= THROW_CHORD_TICKS + 1; gap++) {
      let state = step(scene(), [press('P1', { [first]: true })]);
      state = run(state, gap - 1, [press('P1', { [first]: true })]);
      state = step(state, [press('P1', { [first]: true, [second]: true })]);
      expect(fighter(state, 'P1').grabFrames !== undefined, `gap ${gap}`).toBe(gap <= THROW_CHORD_TICKS);
    }
  });

  it('throws after the startup: a small damage, displacement and a knockdown', () => {
    let state = run(step(scene(), [grab()]), STANDING_THROW_STARTUP_TICKS - 1);
    expect(fighter(state, 'P2').health).toBe(100);
    state = step(state, []);
    expect(fighter(state, 'P2')).toMatchObject({ health: 100 - STANDING_THROW_DAMAGE, thrownBy: 'P1', downTicks: KNOCKDOWN_TICKS, hitsReceived: 1 });
    expect(fighter(state, 'P1').score).toBe(STANDING_THROW_POINTS);
    expect(fighter(state, 'P1').grabTarget).toBeUndefined();
    expect(state.events).toEqual([{ tick: state.tick, type: 'HitLanded', attacker: 'P1', target: 'P2', move: 'throw' }]);
    state = landed(state);
    expect(fighter(state, 'P2').x).toBeGreaterThan(114 + 40);
    expect(fighter(state, 'P2')).toMatchObject({
      z: 0, health: 100 - STANDING_THROW_DAMAGE, downTicks: KNOCKDOWN_TICKS, grabImmunity: GRAB_IMMUNITY_TICKS,
    });
  });

  it('roots the thrower until the action is over, then frees them', () => {
    let state = step(scene(), [grab()]);
    const walk = press('P1', { moveX: -1, punch: true });
    for (let tick = 0; tick < 200 && fighter(state, 'P1').grabFrames; tick++) {
      expect(fighter(state, 'P1').x).toBe(100);
      expect(fighter(state, 'P1').attackMove).toBeNull();
      state = step(state, [walk]);
    }
    state = step(state, [press('P1', { moveX: -1 })]);
    expect(fighter(state, 'P1').x).toBeLessThan(100);
  });

  it('knocks down a bystander with the thrown body, without damage', () => {
    let state = patch(scene({}, ['P1', 'P2', 'P3']), 'P3', { x: 140, y: 150 });
    state = landed(connected(state));
    expect(fighter(state, 'P3')).toMatchObject({ health: 100 });
    expect(fighter(state, 'P3').downTicks).toBeGreaterThan(0);
  });

  it.each<[string, Partial<Fighter>]>([
    ['out of reach', { x: 100 + GRAB_REACH_X + 1 }],
    ['behind', { x: 86 }],
    ['in the air', { z: 10 }],
    ['protected', { protection: 20 }],
    ['grab immune', { grabImmunity: 50 }],
    ['knocked out', { health: 0, koTimer: 100 }],
  ])('leaves the attack alone with the opponent %s', (_, changes) => {
    const state = step(patch(scene(), 'P2', changes), [grab()]);
    expect(fighter(state, 'P1').grabFrames).toBeUndefined();
    expect(fighter(state, 'P1').attackMove).toBe('punch');
  });

  it('never grabs a teammate', () => {
    const state = step(patch(patch(scene(), 'P1', { team: 'players' }), 'P2', { team: 'players' }), [grab()]);
    expect(fighter(state, 'P1').grabFrames).toBeUndefined();
  });

  it('is not possible while carrying an item', () => {
    const state = step({ ...scene(), objects: bottle({ state: 'held', holder: 'P1', z: 12, vx: undefined, vz: undefined }) }, [grab()]);
    expect(fighter(state, 'P1').grabFrames).toBeUndefined();
    expect(state.objects?.[0]).toMatchObject({ state: 'held', holder: 'P1' });
  });

  it('prefers a standing opponent over a downed body, and still lifts the body alone', () => {
    const state = patch(patch(scene({}, ['P1', 'P2', 'P3']), 'P2', { downTicks: 60 }), 'P3', { x: 118, y: 150 });
    expect(fighter(step(state, [grab()]), 'P1')).toMatchObject({ grabTarget: 'P3' });
    const alone = patch(state, 'P3', { x: 300 });
    expect(fighter(step(alone, [grab()]), 'P1')).toMatchObject({ throwTarget: 'P2', throwFrames: BODY_THROW_TICKS });
  });

  it('is interrupted by an attack during the startup', () => {
    let state = step(scene(), [grab()]);
    state = run(state, MOVES.punch.startup + 1, [press('P2', { punch: true })]);
    expect(fighter(state, 'P1')).toMatchObject({ health: 100 - MOVES.punch.damage });
    expect(fighter(state, 'P1').grabFrames).toBeUndefined();
    expect(fighter(state, 'P1').grabTarget).toBeUndefined();
    state = run(state, 30);
    expect(fighter(state, 'P2').health).toBe(100);
    expect(fighter(state, 'P2').thrownBy).toBeUndefined();
  });

  it.each<[string, PlayerInput]>([
    ['walks out of reach', press('P2', { moveX: 1 })],
    ['jumps', press('P2', { jump: true })],
  ])('whiffs when the opponent %s in time', (_, escape) => {
    let state = patch(scene(), 'P2', { x: 100 + GRAB_REACH_X - 4 });
    state = run(step(state, [grab()]), STANDING_THROW_STARTUP_TICKS, [escape]);
    expect(fighter(state, 'P2')).toMatchObject({ health: 100 });
    expect(fighter(state, 'P2').thrownBy).toBeUndefined();
    // The recovery is still owed.
    expect(fighter(state, 'P1').grabFrames).toBe(STANDING_THROW_RECOVERY_TICKS);
  });

  it('clashes when two fighters grab each other at the same moment', () => {
    let state = step(scene(), [grab('P1'), grab('P2')]);
    state = run(state, STANDING_THROW_STARTUP_TICKS);
    for (const id of ['P1', 'P2']) {
      expect(fighter(state, id)).toMatchObject({ health: 100, grabFrames: STANDING_THROW_RECOVERY_TICKS });
      expect(fighter(state, id).thrownBy).toBeUndefined();
    }
  });

  it('can knock out, and then there is no flight', () => {
    const state = connected(patch(scene(), 'P2', { health: STANDING_THROW_DAMAGE }));
    expect(fighter(state, 'P2')).toMatchObject({ health: 0, koTimer: 180 });
    expect(fighter(state, 'P2').thrownBy).toBeUndefined();
    expect(fighter(state, 'P2').downTicks).toBeUndefined();
    expect(fighter(state, 'P1')).toMatchObject({ koCount: 1, score: STANDING_THROW_POINTS + 500 });
  });

  it.each([...ARENA_RULE_IDS, undefined])('works in arena %s', arena => {
    const state = connected(scene(arena ? { arena: arena as ArenaId } : {}));
    expect(fighter(state, 'P2').thrownBy).toBe('P1');
  });
});

describe('guard', () => {
  it('keeps the values as data', () => {
    expect([GUARD_ACTIVE_TICKS, GUARD_RECOVERY_TICKS, GUARD_COOLDOWN_TICKS, GUARD_PUSHBACK_PX]).toEqual([24, 10, 30, 3]);
    expect(GUARD_TICKS).toBe(64);
  });

  it('starts on punch and jump pressed together, without a jump or a punch', () => {
    const state = step(scene(), [guard()]);
    expect(fighter(state, 'P1')).toMatchObject({ guardFrames: GUARD_TICKS, z: 0, vz: 0, attackMove: null, attackFrames: 0 });
    expect(isGuarding(fighter(state, 'P1'))).toBe(true);
  });

  it.each([['punch', 'jump'], ['jump', 'punch']] as const)('buffers %s followed by %s', (first, second) => {
    for (let gap = 1; gap <= THROW_CHORD_TICKS + 1; gap++) {
      let state = step(scene(), [press('P1', { [first]: true })]);
      state = run(state, gap - 1, [press('P1', { [first]: true })]);
      state = step(state, [press('P1', { [first]: true, [second]: true })]);
      const buffered = gap <= THROW_CHORD_TICKS;
      expect(isGuarding(fighter(state, 'P1')), `gap ${gap}`).toBe(buffered);
      // A buffered jump-first guard takes the jump back.
      if (buffered) expect(fighter(state, 'P1'), `gap ${gap}`).toMatchObject({ z: 0, vz: 0, attackMove: null });
    }
  });

  it('does not treat a released first button as part of the chord', () => {
    let state = step(scene(), [press('P1', { jump: true })]);
    state = step(state, [press('P1', { punch: true })]);
    expect(isGuarding(fighter(state, 'P1'))).toBe(false);
  });

  it('cannot be held: one press is one short guard, with a cooldown', () => {
    let state = scene();
    let guarded = 0;
    for (let tick = 0; tick < 300; tick++) {
      state = step(state, [guard()]);
      if (isGuarding(fighter(state, 'P1'))) guarded++;
    }
    expect(guarded).toBe(GUARD_ACTIVE_TICKS);

    state = step(scene(), [guard()]);
    // A new press while the lockout still runs does nothing.
    state = run(state, GUARD_ACTIVE_TICKS + GUARD_RECOVERY_TICKS + 2);
    state = step(state, [guard()]);
    expect(isGuarding(fighter(state, 'P1'))).toBe(false);
    state = run(state, GUARD_TICKS);
    expect(fighter(state, 'P1').guardFrames).toBeUndefined();
    expect(isGuarding(fighter(step(state, [guard()]), 'P1'))).toBe(true);
  });

  it('roots the guard and its recovery, and frees the fighter for the cooldown', () => {
    let state = step(scene(), [guard()]);
    const walk = press('P1', { moveX: -1, kick: true });
    state = run(state, GUARD_ACTIVE_TICKS + GUARD_RECOVERY_TICKS - 1, [walk]);
    expect(fighter(state, 'P1')).toMatchObject({ x: 100, attackMove: null });
    state = run(state, 2, [press('P1', { moveX: -1 })]);
    expect(fighter(state, 'P1').x).toBeLessThan(100);
  });

  it.each<[Move, number, number]>([
    ['punch', 114, 150], ['kick', 114, 150], ['jumpkick', 114, 150],
    ['punch', 86, 150], ['kick', 100 + 10, 162], ['kick', 90, 140],
  ])('blocks a %s from x=%i y=%i whatever the guard faces', (move, x, y) => {
    let state = step(scene(), [guard()]);
    state = patch(state, 'P2', { x, y, facing: x >= 100 ? -1 : 1, ...striking(move) });
    state = step(state, []);
    const facing = x >= 100 ? -1 : 1;
    expect(fighter(state, 'P1')).toMatchObject({ health: 100, hitsReceived: 0, hitstun: 0, x: 100 + facing * GUARD_PUSHBACK_PX });
    expect(fighter(state, 'P1').downTicks).toBeUndefined();
    expect(fighter(state, 'P2').score).toBe(0);
    expect(state.events).toEqual([]);
    expect(state.hitStopTicks).toBe(HIT_STOP_TICKS);
    // One push per strike, not one per active tick.
    state = run(state, 12);
    expect(fighter(state, 'P1')).toMatchObject({ health: 100, x: 100 + facing * GUARD_PUSHBACK_PX });
  });

  it('is open again in its recovery', () => {
    let state = run(step(scene(), [guard()]), GUARD_ACTIVE_TICKS);
    expect(isGuarding(fighter(state, 'P1'))).toBe(false);
    state = step(patch(state, 'P2', striking('punch')), []);
    expect(fighter(state, 'P1').health).toBe(100 - MOVES.punch.damage);
  });

  it('keeps the lockout when a hit lands in the recovery', () => {
    let state = run(step(scene(), [guard()]), GUARD_ACTIVE_TICKS);
    state = step(patch(state, 'P2', striking('punch')), []);
    expect(fighter(state, 'P1').guardFrames).toBe(GUARD_COOLDOWN_TICKS);
  });

  it('takes no damage from a thrown bottle: it breaks on the guard with a small push', () => {
    let state = step(scene(), [guard()]);
    state = step({ ...state, objects: bottle({ x: 97 }) }, []);
    expect(fighter(state, 'P1')).toMatchObject({ health: 100, hitsReceived: 0, x: 100 + GUARD_PUSHBACK_PX });
    expect(state.objects).toBeUndefined();
    expect(state.events).toEqual([]);
  });

  it('works with an item in hand and keeps the item', () => {
    let state = { ...scene(), objects: bottle({ state: 'held', holder: 'P1', z: 12, vx: undefined, vz: undefined }) } as GameState;
    state = step(state, [guard()]);
    state = step(patch(state, 'P2', striking('kick')), []);
    expect(fighter(state, 'P1').health).toBe(100);
    expect(state.objects?.[0]).toMatchObject({ state: 'held', holder: 'P1' });
    expect(run(state, 5, [press('P1', { grab: true })]).objects?.[0]).toMatchObject({ state: 'held', holder: 'P1' });
  });

  it('is beaten by a standing throw', () => {
    let state = step(scene(), [guard('P2')]);
    state = step(state, [grab(), guard('P2')]);
    state = run(state, STANDING_THROW_STARTUP_TICKS, [guard('P2')]);
    expect(fighter(state, 'P2')).toMatchObject({ health: 100 - STANDING_THROW_DAMAGE, thrownBy: 'P1' });
    expect(isGuarding(fighter(state, 'P2'))).toBe(false);
  });

  it('does not stop a thrown body', () => {
    let state = patch(scene({}, ['P1', 'P2', 'P3']), 'P3', { x: 140, y: 150 });
    state = step(state, [grab()]);
    state = run(step(state, [guard('P3')]), 30);
    expect(fighter(state, 'P3').downTicks).toBeGreaterThan(0);
    expect(fighter(state, 'P3').health).toBe(100);
  });

  it.each<[string, Partial<Fighter>]>([
    ['while stunned', { hitstun: 5 }],
    ['while knocked down', { downTicks: 40 }],
    ['high in a jump', { z: 30, vz: 1 }],
  ])('cannot start %s', (_, changes) => {
    const state = step(patch(scene(), 'P1', changes), [guard()]);
    expect(fighter(state, 'P1').guardFrames).toBeUndefined();
  });

  it('counts down only on live ticks', () => {
    const state = step({ ...step(scene(), [guard()]), hitStopTicks: 3 }, []);
    expect(fighter(state, 'P1').guardFrames).toBe(GUARD_TICKS);
  });
});

describe('snapshots, controls, bots and presentation', () => {
  it('round-trips every tick of a guarded exchange and a standing throw byte for byte', () => {
    let state = step(scene(), [grab()]);
    for (let tick = 0; tick < 150; tick++) {
      const bytes = encodeStateSnapshot({ version: 1, state });
      expect(encodeStateSnapshot(decodeStateSnapshot(bytes))).toEqual(bytes);
      state = step(state, tick === 60 ? [guard()] : []);
    }
  });

  it('leaves the new fields out of an idle snapshot', () => {
    const text = encodeStateSnapshot({ version: 1, state: scene() });
    expect(text).not.toMatch(/guardFrames|grabFrames|grabTarget/);
  });

  it('rejects impossible combinations', () => {
    const base = scene();
    const bad: Partial<Fighter>[] = [
      { guardFrames: GUARD_TICKS + 1 }, { guardFrames: 1.5 }, { guardFrames: -1 },
      { grabFrames: STANDING_THROW_TICKS + 1, grabTarget: 'P2' }, { grabTarget: 'P2' },
      { grabFrames: 5, grabTarget: 'P1' }, { grabFrames: 5, grabTarget: 'P9' },
      { grabFrames: STANDING_THROW_TICKS }, { grabFrames: STANDING_THROW_RECOVERY_TICKS, grabTarget: 'P2' },
      { guardFrames: GUARD_TICKS, ...striking('punch') }, { guardFrames: GUARD_TICKS, downTicks: 10 },
      { grabFrames: 20, ...striking('punch') }, { grabFrames: 20, downTicks: 10 },
      { grabFrames: 20, guardFrames: GUARD_TICKS },
    ];
    for (const changes of bad) {
      expect(() => parseStateSnapshot({ version: 1, state: patch(base, 'P1', changes) }), JSON.stringify(changes)).toThrow();
    }
  });

  it('gets both chords from the keyboard and a gamepad', () => {
    const keys = (...down: string[]) => (code: string) => down.includes(code);
    const pad = (...down: number[]) => ({ axes: [0, 0], buttons: [0, 1, 2, 3, 4].map(i => ({ pressed: down.includes(i) })) });
    for (const input of [
      keyboardPlayerInput('P1', keys('KeyF', 'Space')),
      { ...keyboardPlayerInput('P2', keys('KeyL', 'KeyK')), playerId: 'P1' },
      gamepadPlayerInput('P1', pad(2, 0)),
    ]) expect(isGuarding(fighter(step(scene(), [input]), 'P1'))).toBe(true);
    for (const input of [
      keyboardPlayerInput('P1', keys('KeyF', 'KeyG')),
      gamepadPlayerInput('P1', pad(2, 1)),
    ]) expect(fighter(step(scene(), [input]), 'P1').grabTarget).toBe('P2');
  });

  it('lets a bot grab a guarding opponent and guard a strike, deterministically', () => {
    let threw = 0;
    let guarded = 0;
    for (let seed = 1; seed <= 20; seed++) {
      let state = patch(scene(), 'P2', { guardFrames: GUARD_TICKS });
      for (let tick = 0; tick < 20; tick++) {
        const input = botInput(state, 'P1', seed);
        expect(input).toEqual(botInput(state, 'P1', seed));
        state = step(state, [input]);
        if (fighter(state, 'P1').grabFrames) { threw++; break; }
      }
      // Five ticks into the wind-up: past every bot's reaction time, not yet active.
      const struck = patch(patch(scene(), 'P1', { x: 70 }), 'P2', { x: 96, attackMove: 'kick', attackFrames: 24, attackCooldown: 24 });
      if (isGuarding(fighter(step(struck, [botInput(struck, 'P1', seed)]), 'P1'))) guarded++;
    }
    expect(threw).toBeGreaterThan(10);
    expect(guarded).toBeGreaterThan(0);
    expect(guarded).toBeLessThan(15);
  });

  it('uses both moves in whole bot matches', () => {
    let grabs = 0;
    let guards = 0;
    for (const seed of [1, 2, 3, 4]) {
      let state = createState(['P1', 'P2', 'P3', 'P4'], 'fighting');
      for (let tick = 0; tick < 3600 && state.phase === 'fighting'; tick++) {
        state = step(state, botInputs(state, ['P1', 'P2', 'P3', 'P4'], seed));
        grabs += state.fighters.filter(f => f.grabFrames === STANDING_THROW_TICKS).length;
        guards += state.fighters.filter(f => f.guardFrames === GUARD_TICKS).length;
      }
    }
    expect(grabs).toBeGreaterThan(0);
    expect(guards).toBeGreaterThan(0);
  });

  it('names the animations from the state', () => {
    let state = step(scene(), [guard()]);
    expect(knockdownTag(fighter(state, 'P1'))).toBe('guard');
    expect(knockdownProgress(fighter(state, 'P1'))).toBe(0);
    state = run(state, GUARD_ACTIVE_TICKS);
    expect(knockdownTag(fighter(state, 'P1'))).toBeUndefined();

    state = step(scene(), [grab()]);
    expect(knockdownTag(fighter(state, 'P1'))).toBe('grab');
    state = run(state, STANDING_THROW_STARTUP_TICKS);
    expect(knockdownTag(fighter(state, 'P1'))).toBe('throw-body');
    expect(knockdownTag(fighter(state, 'P2'))).toBe('thrown');
    expect(knockdownProgress(fighter(state, 'P1'))).toBeGreaterThanOrEqual(0.5);
    expect(knockdownProgress(fighter(state, 'P1'))).toBeLessThan(1);
  });

  it('sounds the standing throw as a hit', () => {
    const cues: string[] = [];
    const bridge = new CueBridge(cue => cues.push(cue));
    let state = scene();
    bridge.observe(state);
    state = step(state, [grab()]);
    for (let tick = 0; tick < 60; tick++) {
      bridge.observe(state);
      state = step(state, []);
    }
    expect(cues).toContain('heavy-hit');
    expect(cues).not.toContain('jump');
  });
});
