import { describe, expect, it } from 'vitest';
import {
  KNOCKDOWN_PROTECTION_TICKS, KNOCKDOWN_TICKS, MOVES, createState, step, type MatchSetup,
} from '../src/game/simulation/step';
import {
  BODY_CARRY_TICKS, BODY_PICKUP_TICKS, BODY_RECOVERY_TICKS, BODY_THROW_SPEED_X, BODY_THROW_TICKS,
  CARRY_Z, GRAB_IMMUNITY_TICKS, GRAB_REACH_X, THROW_CHORD_TICKS, throwPhase,
} from '../src/game/simulation/bodyThrow';
import { decodeStateSnapshot, encodeStateSnapshot, parseStateSnapshot } from '../src/game/protocol/stateSnapshot';
import { botInput, botInputs } from '../src/game/input/botPolicy';
import { keyboardPlayerInput } from '../src/game/input/keyboardMapping';
import { gamepadPlayerInput } from '../src/game/input/gamepadMapping';
import { knockdownTag } from '../src/game/presentation/knockdownPose';
import { CueBridge } from '../src/game/presentation/audio/cueBridge';
import { ARENA_RULE_IDS } from '../src/game/simulation/arenas';
import type { ArenaId, Fighter, GameState, Move, PlayerInput } from '../src/game/simulation/types';

const neutral = (playerId: string): PlayerInput => ({ playerId, moveX: 0, moveY: 0, jump: false });
const press = (playerId: string, buttons: Partial<PlayerInput>): PlayerInput => ({ ...neutral(playerId), ...buttons });
const chord = (playerId = 'P1'): PlayerInput => press(playerId, { punch: true, kick: true });
const fighter = (state: GameState, id: string): Fighter => state.fighters.find(f => f.id === id)!;
const patch = (state: GameState, id: string, changes: Partial<Fighter>): GameState => ({
  ...state, fighters: state.fighters.map(f => f.id === id ? { ...f, ...changes } : f),
});
const attacking = (move: Move): Partial<Fighter> => {
  const frames = MOVES[move].active + MOVES[move].recovery;
  return { attackMove: move, attackFrames: frames, attackCooldown: frames, hitTargets: [] };
};

/** P1 stands at x=100 facing right; P2 lies knocked down in reach. */
function scene(setup: MatchSetup = {}, ids = ['P1', 'P2']): GameState {
  let state = createState(ids, 'fighting', setup);
  ids.forEach((id, index) => { state = patch(state, id, { x: 100 + index * 120, y: 150, facing: 1 }); });
  return patch(state, 'P2', { x: 114, downTicks: 60 });
}

function run(state: GameState, ticks: number, inputs: PlayerInput[] = []): GameState {
  let next = state;
  for (let tick = 0; tick < ticks; tick++) next = step(next, inputs);
  return next;
}

const lifted = (state = scene()): GameState => run(step(state, [chord()]), BODY_PICKUP_TICKS);
const released = (state = scene()): GameState => run(lifted(state), BODY_CARRY_TICKS);
const landed = (state: GameState, id = 'P2'): GameState => {
  let next = state;
  for (let tick = 0; tick < 200 && fighter(next, id).thrownBy; tick++) next = step(next, []);
  return next;
};
const picking = (state: GameState): boolean => fighter(state, 'P1').throwTarget === 'P2';

describe('picking up a downed fighter', () => {
  it('keeps the timings as data', () => {
    expect([THROW_CHORD_TICKS, BODY_PICKUP_TICKS, BODY_CARRY_TICKS, BODY_RECOVERY_TICKS, GRAB_IMMUNITY_TICKS])
      .toEqual([4, 24, 18, 16, 180]);
    // Slower than any strike: longer than the longest attack startup by far.
    expect(BODY_PICKUP_TICKS).toBeGreaterThan(3 * MOVES.kick.startup);
  });

  it('starts on punch and kick pressed together', () => {
    const state = step(scene(), [chord()]);
    expect(fighter(state, 'P1')).toMatchObject({ throwFrames: BODY_THROW_TICKS, throwTarget: 'P2', attackMove: null, attackFrames: 0 });
  });

  it.each([['punch', 'kick'], ['kick', 'punch']] as const)('buffers %s followed by %s for four ticks', (first, second) => {
    for (let gap = 1; gap <= THROW_CHORD_TICKS + 1; gap++) {
      let state = step(scene(), [press('P1', { [first]: true })]);
      state = run(state, gap - 1, [press('P1', { [first]: true })]);
      state = step(state, [press('P1', { [first]: true, [second]: true })]);
      expect(picking(state), `gap ${gap}`).toBe(gap <= THROW_CHORD_TICKS);
      expect(fighter(state, 'P1').attackMove, `gap ${gap}`).toBe(gap <= THROW_CHORD_TICKS ? null : first);
    }
  });

  it('does not treat a tapped and released button as part of the chord', () => {
    let state = step(scene(), [press('P1', { punch: true })]);
    state = step(state, [press('P1', { kick: true })]);
    expect(picking(state)).toBe(false);
  });

  it('leaves the attacks alone when there is nobody to pick up', () => {
    // Standing and out of reach: a standing opponent within reach is thrown instead.
    const state = step(patch(scene(), 'P2', { downTicks: undefined, x: 200 }), [chord()]);
    expect(fighter(state, 'P1').attackMove).toBe('punch');
    expect(fighter(state, 'P1').throwFrames).toBeUndefined();
  });

  it.each<[string, Partial<Fighter>, Partial<Fighter>?]>([
    ['a knocked out body', { downTicks: undefined, health: 0, koTimer: 100 }],
    ['an eliminated fighter', { downTicks: undefined, health: 0, eliminated: true }],
    ['a body still in the air', { z: 10 }],
    ['a body just thrown', { grabImmunity: 20 }],
    ['a body behind', { x: 90 }],
    ['a body out of reach', { x: 100 + GRAB_REACH_X + 1 }],
    ['a teammate', { team: 'players' }, { team: 'players' }],
    ['anything while jumping', {}, { z: 10, vz: 1 }],
  ])('cannot pick up %s', (_label, target, self) => {
    const state = step(patch(patch(scene(), 'P2', target), 'P1', self ?? {}), [chord()]);
    expect(fighter(state, 'P1').throwFrames).toBeUndefined();
  });

  it('is not possible while carrying an item', () => {
    const state: GameState = { ...scene(), objects: [{ id: 'O1', kind: 'bottle', x: 100, y: 150, z: 12, state: 'held', holder: 'P1' }] };
    const next = step(state, [chord()]);
    expect(fighter(next, 'P1').throwFrames).toBeUndefined();
    expect(next.objects?.[0]).toMatchObject({ state: 'held', holder: 'P1' });
  });

  it('gives up the protection and roots the fighter', () => {
    let state = step(patch(scene(), 'P1', { protection: 60 }), [chord()]);
    expect(fighter(state, 'P1').protection).toBe(0);
    state = run(state, 10, [press('P1', { moveX: -1, moveY: 1, jump: true, grab: true })]);
    expect(fighter(state, 'P1')).toMatchObject({ x: 100, y: 150, z: 0, facing: 1, attackMove: null });
  });

  it('fails when the downed fighter stands up first', () => {
    const state = run(step(patch(scene(), 'P2', { downTicks: 10 }), [chord()]), 12);
    expect(fighter(state, 'P1').throwFrames).toBeUndefined();
    expect(fighter(state, 'P2').protection).toBeGreaterThan(0);
  });
});

describe('interrupting a pickup or a lift', () => {
  const threeWay = (): GameState => patch(scene({}, ['P1', 'P2', 'P3']), 'P3', { x: 80, facing: 1 });
  const strikeP1 = (state: GameState, move: Move = 'punch'): GameState => step(patch(state, 'P3', attacking(move)), []);

  it('is stopped by a hit during the slow pickup', () => {
    const state = strikeP1(step(threeWay(), [chord()]));
    expect(fighter(state, 'P1').throwFrames).toBeUndefined();
    expect(fighter(state, 'P1').throwTarget).toBeUndefined();
    expect(fighter(state, 'P2').carriedBy).toBeUndefined();
    expect(fighter(state, 'P2').downTicks).toBeGreaterThan(0);
  });

  it('drops the body without damage when the carrier is hit, and it gets up on its own', () => {
    const before = lifted(threeWay());
    let state = strikeP1(before);
    expect(fighter(state, 'P1').throwFrames).toBeUndefined();
    expect(fighter(state, 'P2').carriedBy).toBeUndefined();
    expect(fighter(state, 'P2').downTicks).toBe(fighter(before, 'P2').downTicks);
    state = run(state, 30);
    expect(fighter(state, 'P2')).toMatchObject({ z: 0, health: 100 });
    state = run(state, KNOCKDOWN_TICKS);
    expect(fighter(state, 'P2').downTicks).toBeUndefined();
  });

  it.each(['jumpkick', 'kick'] as const)('drops the body when a %s lands on the carrier', move => {
    const state = strikeP1(lifted(threeWay()), move);
    expect(fighter(state, 'P2').carriedBy).toBeUndefined();
  });

  it('drops the body when the carrier is knocked out', () => {
    const state = strikeP1(patch(lifted(threeWay()), 'P1', { health: 5 }));
    expect(fighter(state, 'P1').koTimer).toBeGreaterThan(0);
    expect(fighter(state, 'P2').carriedBy).toBeUndefined();
    expect(() => encodeStateSnapshot({ version: 1, state })).not.toThrow();
  });

  it('drops the body when a thrown bottle hits the carrier', () => {
    const state = step({ ...lifted(), objects: [{ id: 'O1', kind: 'bottle', x: 97, y: 150, z: 20, state: 'airborne', holder: 'P2', vx: 3, vz: 0 }] }, []);
    expect(fighter(state, 'P1').downTicks).toBe(KNOCKDOWN_TICKS);
    expect(fighter(state, 'P2').carriedBy).toBeUndefined();
  });

  it('lets only one of two fighters lift the same body', () => {
    let state = patch(scene({}, ['P1', 'P2', 'P3']), 'P3', { x: 128, facing: -1 });
    state = run(step(state, [chord('P1'), chord('P3')]), BODY_PICKUP_TICKS);
    expect(fighter(state, 'P2').carriedBy).toBe('P1');
    expect(fighter(state, 'P3').throwFrames).toBeUndefined();
  });
});

describe('carrying and throwing', () => {
  it('lifts after the pickup and holds the body out of play', () => {
    const state = lifted();
    const body = fighter(state, 'P2');
    expect(body).toMatchObject({ carriedBy: 'P1', x: 100, y: 150, z: CARRY_Z, health: 100 });
    expect(throwPhase(fighter(state, 'P1'))).toBe('carry');
    const later = run(state, 10, [press('P2', { moveX: 1, jump: true, punch: true })]);
    expect(fighter(later, 'P2')).toMatchObject({ downTicks: body.downTicks, z: CARRY_Z, attackMove: null, x: 100 });
  });

  it('can turn while carrying and throws the way it faces', () => {
    let state = step(lifted(), [press('P1', { moveX: -1 })]);
    expect(fighter(state, 'P1')).toMatchObject({ facing: -1, x: 100 });
    state = run(state, BODY_CARRY_TICKS - 1);
    expect(fighter(state, 'P2')).toMatchObject({ thrownBy: 'P1', thrownVx: -BODY_THROW_SPEED_X });
    expect(fighter(state, 'P2').x).toBeLessThan(100);
  });

  it('flies, lands on the floor knocked down and costs no health', () => {
    const before = released();
    expect(fighter(before, 'P2')).toMatchObject({ thrownBy: 'P1' });
    expect(fighter(before, 'P2').carriedBy).toBeUndefined();
    const state = landed(before);
    const body = fighter(state, 'P2');
    expect(body).toMatchObject({ health: 100, z: 0, downTicks: KNOCKDOWN_TICKS, grabImmunity: GRAB_IMMUNITY_TICKS, hitsReceived: 0 });
    expect(body.x - 100).toBeGreaterThan(50);
    expect(body.x - 100).toBeLessThan(100);
    expect(fighter(state, 'P1')).toMatchObject({ score: 0, koCount: 0 });
    expect(run(before, 1).events).toEqual([]);
  });

  it('frees the thrower after the recovery', () => {
    let state = released();
    expect(throwPhase(fighter(state, 'P1'))).toBe('recovery');
    state = run(state, BODY_RECOVERY_TICKS);
    expect(fighter(state, 'P1').throwFrames).toBeUndefined();
  });

  it('stays inside the arena', () => {
    const state = landed(released(patch(patch(scene(), 'P1', { x: 340 }), 'P2', { x: 354 })));
    expect(fighter(state, 'P2').x).toBe(368);
  });

  it('knocks down every standing fighter in the way without damage and without launching them', () => {
    let state = released(patch(patch(scene({}, ['P1', 'P2', 'P3', 'P4']), 'P3', { x: 128 }), 'P4', { x: 150 }));
    state = landed(state);
    for (const id of ['P3', 'P4']) {
      expect(fighter(state, id), id).toMatchObject({ health: 100, hitsReceived: 0 });
      expect(fighter(state, id).downTicks, id).toBeGreaterThan(0);
      expect(fighter(state, id).thrownBy, id).toBeUndefined();
      expect(fighter(state, id).grabImmunity, id).toBeUndefined();
    }
    expect(fighter(state, 'P1').score).toBe(0);
  });

  it('passes over protected fighters and the thrower\'s team', () => {
    const spared = (changes: Partial<Fighter>, self: Partial<Fighter> = {}) => {
      const start = patch(patch(scene({}, ['P1', 'P2', 'P3']), 'P1', self), 'P3', { x: 128, ...changes });
      return fighter(landed(released(start)), 'P3').downTicks;
    };
    expect(spared({ protection: 100 })).toBeUndefined();
    expect(spared({ team: 'players' }, { team: 'players' })).toBeUndefined();
    expect(spared({})).toBeGreaterThan(0);
  });

  it('cannot be chained: the landed body is grab immune after standing up', () => {
    let state = landed(released());
    const at = fighter(state, 'P2').x;
    state = patch(state, 'P1', { x: at - 14, facing: 1, throwFrames: undefined });
    for (let tick = 0; tick < 20; tick++) state = step(state, [neutral('P1')]);
    state = step(state, [chord()]);
    expect(fighter(state, 'P1').throwFrames).toBeUndefined();
    // Up again, knocked down again while still immune.
    state = run(state, KNOCKDOWN_TICKS + KNOCKDOWN_PROTECTION_TICKS);
    state = patch(state, 'P2', { downTicks: 40 });
    state = step(state, [chord()]);
    expect(fighter(state, 'P1').throwFrames).toBeUndefined();
    state = run(patch(state, 'P2', { downTicks: undefined }), GRAB_IMMUNITY_TICKS);
    expect(fighter(state, 'P2').grabImmunity).toBeUndefined();
    state = step(patch(state, 'P2', { downTicks: 40 }), [chord()]);
    expect(picking(state)).toBe(true);
  });

  it('pauses with hit stop', () => {
    const start = released();
    const frozen = step({ ...start, hitStopTicks: 3 }, []);
    expect(fighter(frozen, 'P2')).toEqual(fighter(start, 'P2'));
    expect(fighter(frozen, 'P1').throwFrames).toBe(fighter(start, 'P1').throwFrames);
  });

  it('works in every mode and arena', () => {
    const setups: MatchSetup[] = [
      {}, { mode: 'last-man-standing' }, { mode: 'deathmatch' },
      { mode: 'wave', teams: { P1: 'players', P2: 'enemies' } }, { mode: 'wave', teams: { P1: 'enemies', P2: 'players' } },
      // Every arena the rules know, so a new one is covered without editing this.
      ...ARENA_RULE_IDS.filter(id => id !== 'station').map(id => ({ arena: id as ArenaId })),
    ];
    for (const setup of setups) {
      const state = landed(released(scene(setup)));
      expect(fighter(state, 'P2'), JSON.stringify(setup)).toMatchObject({ health: 100, downTicks: KNOCKDOWN_TICKS });
      // A client that joins mid-carry has to get the same match, arena included.
      // Compared as canonical bytes: stocks modes omit `eliminated: false`.
      const bytes = (snapshot: GameState) => encodeStateSnapshot({ version: 1, state: snapshot });
      const carried = lifted(scene(setup));
      const joined = decodeStateSnapshot(bytes(carried)).state;
      expect(joined.arena, JSON.stringify(setup)).toBe(setup.arena);
      expect(bytes(run(joined, 80)), JSON.stringify(setup)).toEqual(bytes(run(carried, 80)));
      expect(() => encodeStateSnapshot({ version: 1, state }), JSON.stringify(setup)).not.toThrow();
    }
  });
});

describe('the same two buttons on every device', () => {
  it('reads punch and kick together from the keyboard and a gamepad', () => {
    const keys = new Set(['KeyF', 'KeyG']);
    const p2 = new Set(['KeyL', 'KeyJ']);
    const pad = { axes: [0, 0], buttons: [{}, { pressed: true }, { pressed: true }] };
    for (const input of [
      keyboardPlayerInput('P1', code => keys.has(code)),
      { ...keyboardPlayerInput('P2', code => p2.has(code)), playerId: 'P1' },
      gamepadPlayerInput('P1', pad),
    ]) {
      expect(picking(step(scene(), [input]))).toBe(true);
    }
  });
});

describe('body throw snapshots', () => {
  it.each([['pickup', (): GameState => step(scene(), [chord()])], ['carry', (): GameState => lifted()], ['flight', (): GameState => released()]] as const)(
    'round-trips mid %s and replays identically', (_label, make) => {
      const state = make();
      const restored = decodeStateSnapshot(encodeStateSnapshot({ version: 1, state })).state;
      expect(run(restored, 200)).toEqual(run(state, 200));
    });

  it('adds nothing to a fighter that is not involved', () => {
    const bytes = encodeStateSnapshot({ version: 1, state: createState(['P1', 'P2'], 'fighting') });
    for (const key of ['throwFrames', 'throwTarget', 'carriedBy', 'thrownBy', 'thrownVx', 'grabImmunity']) {
      expect(bytes).not.toContain(`"${key}"`);
    }
  });

  it('rejects states the simulation cannot produce', () => {
    const base = scene();
    const bad: [string, Partial<Fighter>][] = [
      ['P1', { throwFrames: BODY_THROW_TICKS + 1 }], ['P1', { throwFrames: 0.5 }],
      ['P1', { throwTarget: 'P2' }], ['P1', { throwFrames: 50, throwTarget: 'P9' }],
      ['P1', { throwFrames: 50, throwTarget: 'P1' }], ['P1', { throwFrames: 50 }],
      ['P1', { throwFrames: 20, throwTarget: 'P2' }],
      ['P2', { carriedBy: 'P1' }], ['P2', { thrownBy: 'P1' }], ['P2', { thrownVx: 4 }],
      ['P1', { thrownBy: 'P2', thrownVx: 4 }], ['P2', { grabImmunity: GRAB_IMMUNITY_TICKS + 1 }],
    ];
    for (const [id, changes] of bad) {
      expect(() => parseStateSnapshot({ version: 1, state: patch(base, id, changes) }), JSON.stringify(changes)).toThrow();
    }
  });
});

describe('bots and bodies', () => {
  const botScene = (): GameState => patch(scene({}, ['P1', 'P2', 'P3']), 'P3', { x: 40 });
  /** The first seed whose bot wants this body; the policy does not always grab. */
  const playUntilThrow = (seed: number): { state: GameState; thrown: boolean } => {
    let state = botScene();
    for (let tick = 0; tick < 60; tick++) {
      state = step(state, [botInput(state, 'P1', seed), neutral('P2'), neutral('P3')]);
      if (fighter(state, 'P2').thrownBy) return { state, thrown: true };
    }
    return { state, thrown: false };
  };

  it('picks up a downed neighbour and throws it at a standing opponent', () => {
    const seeds = Array.from({ length: 20 }, (_, index) => index + 1).filter(seed => playUntilThrow(seed).thrown);
    expect(seeds.length).toBeGreaterThan(5);
    const { state } = playUntilThrow(seeds[0]!);
    expect(fighter(state, 'P2').thrownVx).toBe(-BODY_THROW_SPEED_X);
  });

  it('sends nothing while it is carried or flying', () => {
    for (const state of [lifted(), released()]) expect(botInput(state, 'P2', 1)).toEqual(neutral('P2'));
  });

  it('throws bodies in deterministic bot matches', () => {
    const play = () => {
      const ids = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8'];
      let state = createState(ids, 'fighting');
      let lifts = 0, throws = 0;
      for (let tick = 0; tick < 7000; tick++) {
        const next = step(state, botInputs(state, ids, 11));
        next.fighters.forEach((f, index) => {
          if (f.carriedBy && !state.fighters[index].carriedBy) lifts++;
          if (f.thrownBy && !state.fighters[index].thrownBy) throws++;
        });
        state = next;
        encodeStateSnapshot({ version: 1, state });
      }
      return { lifts, throws, bytes: encodeStateSnapshot({ version: 1, state }) };
    };
    const first = play();
    expect(first.lifts).toBeGreaterThan(0);
    expect(first.throws).toBeGreaterThan(0);
    expect(play()).toEqual(first);
  }, 30_000);
});

describe('body throw sound', () => {
  it('does not play a jump when a body is lifted, and thuds when it lands', () => {
    const cues: string[] = [];
    const bridge = new CueBridge(cue => cues.push(cue));
    let state = scene();
    bridge.observe(state);
    state = step(state, [chord()]);
    for (let tick = 0; tick < 100; tick++) {
      bridge.observe(state);
      state = step(state, []);
    }
    expect(cues).not.toContain('jump');
    expect(cues.filter(cue => cue === 'body-land')).toHaveLength(1);
    expect(cues).not.toContain('land');
  });
});

describe('body throw pose tags', () => {
  it('names each stage for the art', () => {
    const tags = (state: GameState) => [knockdownTag(fighter(state, 'P1')), knockdownTag(fighter(state, 'P2'))];
    expect(tags(step(scene(), [chord()]))).toEqual(['grab', 'down']);
    expect(tags(lifted())).toEqual(['lift', 'carried']);
    expect(tags(released())).toEqual(['throw-body', 'thrown']);
  });
});
