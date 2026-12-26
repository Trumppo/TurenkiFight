import { describe, expect, it } from 'vitest';
import { botInput, botInputs } from '../src/game/input/botPolicy';
import { predictOwnPath } from '../src/game/networking/ownPrediction';
import { isGuarding } from '../src/game/simulation/closeCombat';
import { decodeStateSnapshot, encodeStateSnapshot, SNAPSHOT_VERSION } from '../src/game/protocol/stateSnapshot';
import { LOOK_IDS, lookArchetypes, lookSpecials, LOOK_SPECIALS } from '../src/game/session/playerIdentity';
import {
  DAZE_IMMUNITY_TICKS, SPECIAL_COOLDOWN_TICKS, SPECIAL_MOVES, SPECIALS, WHISTLE_DAZE_TICKS, isSpecialReady,
} from '../src/game/simulation/specials';
import { COUNTDOWN_TICKS, createState, MATCH_TICKS, MOVES, step } from '../src/game/simulation/step';
import type { Fighter, GameState, PlayerInput, SpecialMove } from '../src/game/simulation/types';

const idle = (playerId: string): PlayerInput => ({ playerId, moveX: 0, moveY: 0, jump: false });
const press = (playerId: string, buttons: Partial<PlayerInput>): PlayerInput => ({ ...idle(playerId), ...buttons });
const chord = (playerId: string) => press(playerId, { kick: true, jump: true });

/** P1 with `special` at x=150 facing right, the others placed at the given x offsets. */
function arena(special: SpecialMove, offsets: number[] = [30]): GameState {
  const ids = ['P1', ...offsets.map((_, i) => `P${i + 2}`)];
  const state = createState({ ids, phase: 'fighting', specials: { P1: special }, items: false });
  Object.assign(state.fighters[0]!, { x: 150, y: 164, facing: 1 });
  offsets.forEach((offset, i) => Object.assign(state.fighters[i + 1]!, { x: 150 + offset, y: 164, facing: -1 }));
  return state;
}

const fighter = (state: GameState, id: string): Fighter => state.fighters.find(f => f.id === id)!;
type Script = (tick: number, state: GameState) => PlayerInput[];

function run(start: GameState, ticks: number, script: Script = () => []): { state: GameState; states: GameState[] } {
  let state = start;
  const states = [state];
  for (let tick = 0; tick < ticks; tick++) {
    state = step(state, script(tick, state));
    states.push(state);
  }
  return { state, states };
}

/** The whole move, started on the first tick, including hit stop. */
const useSpecial = (start: GameState, others: Script = () => [], ticks = 130) =>
  run(start, ticks, (tick, state) => [tick === 0 ? chord('P1') : idle('P1'), ...others(tick, state)]);

const hitsOn = (states: readonly GameState[], target: string) =>
  states.flatMap(state => state.events).filter(event => event.type === 'HitLanded' && event.target === target);

describe('special move data', () => {
  it('gives each of the eight costumes its own move', () => {
    expect(Object.keys(LOOK_SPECIALS)).toEqual([...LOOK_IDS]);
    expect(new Set(Object.values(LOOK_SPECIALS)).size).toBe(8);
    expect([...SPECIAL_MOVES].sort()).toEqual([...Object.values(LOOK_SPECIALS)].sort());
    expect(SPECIAL_COOLDOWN_TICKS).toBe(480);
  });

  it('keeps a match without specials on its earlier bytes', () => {
    const state = createState({ ids: ['P1', 'P2'], phase: 'fighting' });
    const after = run(state, 1, () => [chord('P1')]).state;
    expect(JSON.stringify(after)).not.toMatch(/special|daze/);
    expect(fighter(after, 'P1').attackMove).toBe('kick');
  });

  it('rejects unknown moves and players', () => {
    expect(() => createState({ ids: ['P1'], specials: { P1: 'toString' as SpecialMove } })).toThrow();
    expect(() => createState({ ids: ['P1'], specials: { P2: 'spin' } })).toThrow();
  });
});

describe('the kick and jump chord', () => {
  const started = (state: GameState) => {
    expect(fighter(state, 'P1').attackMove).toBe('spin');
    expect(fighter(state, 'P1').z).toBe(0);
    expect(fighter(state, 'P1').specialCooldown).toBeGreaterThan(SPECIAL_COOLDOWN_TICKS - 8);
  };

  it('starts the move when both are pressed together', () => {
    started(run(arena('spin'), 1, () => [chord('P1')]).state);
  });

  it('takes back a kick when the jump follows within four ticks', () => {
    started(run(arena('spin'), 4, tick => [press('P1', { kick: true, jump: tick === 3 })]).state);
  });

  it('takes back a jump when the kick follows within four ticks', () => {
    started(run(arena('spin'), 4, tick => [press('P1', { jump: true, kick: tick === 3 })]).state);
  });

  it('is too late after the buffer', () => {
    const state = run(arena('spin'), 8, tick => [press('P1', { kick: true, jump: tick === 6 })]).state;
    expect(fighter(state, 'P1').attackMove).toBe('kick');
    expect(fighter(state, 'P1').specialCooldown).toBeUndefined();
  });

  it('leaves the guard and the throw chords alone', () => {
    const guard = run(arena('spin'), 1, () => [press('P1', { punch: true, jump: true })]).state;
    expect(fighter(guard, 'P1').guardFrames).toBeGreaterThan(0);
    const grab = run(arena('spin', [15]), 1, () => [press('P1', { punch: true, kick: true })]).state;
    expect(fighter(grab, 'P1').grabFrames).toBeGreaterThan(0);
  });

  it('recharges in eight seconds and only then works again', () => {
    let state = useSpecial(arena('spin', [200])).state;
    expect(isSpecialReady(fighter(state, 'P1'))).toBe(false);
    state = run(state, 1, () => [chord('P1')]).state;
    expect(fighter(state, 'P1').attackMove).toBe('kick');
    state = run(state, SPECIAL_COOLDOWN_TICKS).state;
    expect(fighter(state, 'P1').specialCooldown).toBeUndefined();
    expect(isSpecialReady(fighter(state, 'P1'))).toBe(true);
    expect(fighter(run(state, 1, () => [chord('P1')]).state, 'P1').attackMove).toBe('spin');
  });

  it('keeps recharging through a knockout', () => {
    const state = arena('spin', [200]);
    Object.assign(fighter(state, 'P1'), { specialCooldown: 100, koTimer: 180, health: 0 });
    expect(fighter(run(state, 120).state, 'P1').specialCooldown).toBeUndefined();
  });

  it('roots the fighter: movement input neither walks nor turns', () => {
    const { state } = run(arena('spin', [200]), 12, tick =>
      [tick === 0 ? chord('P1') : press('P1', { moveX: -1, moveY: 1, jump: true })]);
    expect(fighter(state, 'P1')).toMatchObject({ x: 150, y: 164, facing: 1, z: 0 });
  });
});

describe('each move', () => {
  it('spin hits in front and behind, once each, and pushes away', () => {
    const { state, states } = useSpecial(arena('spin', [30, -30]));
    expect(hitsOn(states, 'P2')).toHaveLength(1);
    expect(hitsOn(states, 'P3')).toHaveLength(1);
    expect(fighter(state, 'P2').x).toBeGreaterThan(180);
    expect(fighter(state, 'P3').x).toBeLessThan(120);
    expect(fighter(state, 'P2').health).toBe(100 - SPECIALS.spin.damage);
  });

  it('pounce leaps far and knocks down on the way down', () => {
    const { state, states } = useSpecial(arena('pounce', [90]));
    expect(Math.max(...states.map(s => fighter(s, 'P1').z))).toBeGreaterThan(25);
    expect(fighter(state, 'P1').x).toBeGreaterThan(220);
    expect(hitsOn(states, 'P2')).toHaveLength(1);
    expect(states.some(s => (fighter(s, 'P2').downTicks ?? 0) > 0)).toBe(true);
    expect(fighter(state, 'P1').z).toBe(0);
  });

  it('quake floors the fighters nearby on both sides', () => {
    const { states } = useSpecial(arena('quake', [40, -40, 90]));
    for (const id of ['P2', 'P3']) expect(states.some(s => (fighter(s, id).downTicks ?? 0) > 0)).toBe(true);
    expect(hitsOn(states, 'P4')).toHaveLength(0);
  });

  it('quake misses a fighter who jumps over it', () => {
    const { states } = useSpecial(arena('quake', [40]), tick => [press('P2', { jump: tick >= 10 })]);
    expect(hitsOn(states, 'P2')).toHaveLength(0);
  });

  it('staff reaches far and shoves far', () => {
    const { state, states } = useSpecial(arena('staff', [60]));
    expect(hitsOn(states, 'P2')).toHaveLength(1);
    expect(fighter(state, 'P2').x - 210).toBeGreaterThan(35);
  });

  it('whistle stops the fighters nearby for a moment', () => {
    const walk: Script = () => [press('P2', { moveX: -1 })];
    const { states } = useSpecial(arena('whistle', [50]), walk);
    const dazed = states.filter(s => (fighter(s, 'P2').dazeFrames ?? 0) > DAZE_IMMUNITY_TICKS);
    expect(dazed.length).toBeGreaterThanOrEqual(WHISTLE_DAZE_TICKS);
    expect(fighter(dazed.at(-1)!, 'P2').x).toBe(fighter(dazed[0]!, 'P2').x);
    // Free again afterwards.
    expect(fighter(states.at(-1)!, 'P2').x).toBeLessThan(fighter(dazed.at(-1)!, 'P2').x);
  });

  it('whistle cancels an attack and cannot daze again during the immunity', () => {
    const state = arena('whistle', [40]);
    Object.assign(fighter(state, 'P2'), { dazeFrames: DAZE_IMMUNITY_TICKS });
    const { states } = useSpecial(state);
    expect(hitsOn(states, 'P2')).toHaveLength(1);
    expect(states.every(s => (fighter(s, 'P2').dazeFrames ?? 0) <= DAZE_IMMUNITY_TICKS)).toBe(true);

    const guarding = useSpecial(arena('whistle', [40]), tick => [press('P2', { punch: tick === 10, kick: false })]);
    const first = guarding.states.find(s => (fighter(s, 'P2').dazeFrames ?? 0) > DAZE_IMMUNITY_TICKS)!;
    expect(fighter(first, 'P2').attackMove).toBeNull();
  });

  it('handbag spins forward and hits several times', () => {
    const { state, states } = useSpecial(arena('handbag', [26]));
    expect(hitsOn(states, 'P2').length).toBeGreaterThanOrEqual(2);
    expect(hitsOn(states, 'P2').length).toBeLessThanOrEqual(3);
    expect(fighter(state, 'P1').x).toBeGreaterThan(190);
    expect(100 - fighter(state, 'P2').health).toBeLessThanOrEqual(3 * SPECIALS.handbag.damage);
  });

  it('slide glides fast and floors whoever is in the way', () => {
    const { state, states } = useSpecial(arena('slide', [55]));
    expect(fighter(state, 'P1').x).toBeGreaterThan(210);
    expect(states.some(s => (fighter(s, 'P2').downTicks ?? 0) > 0)).toBe(true);
  });

  it('slide passes under a jump', () => {
    const { states } = useSpecial(arena('slide', [55]), tick => [press('P2', { jump: tick >= 1 })]);
    expect(hitsOn(states, 'P2')).toHaveLength(0);
  });

  it('rush charges a long straight line and stops at the wall', () => {
    const { state, states } = useSpecial(arena('rush', [100]));
    expect(fighter(state, 'P1').x).toBeGreaterThan(260);
    expect(fighter(state, 'P1').y).toBe(164);
    expect(hitsOn(states, 'P2')).toHaveLength(1);
    const wall = arena('rush', [-100]);
    fighter(wall, 'P1').x = 340;
    expect(fighter(useSpecial(wall).state, 'P1').x).toBe(368);
  });
});

describe('the shared combat rules', () => {
  it.each(SPECIAL_MOVES)('%s is stopped by a guard', special => {
    // A guard is short: raise it just before the move arrives.
    const at = special === 'pounce' ? 18 : Math.max(0, MOVES[special].startup - 4);
    const reach = special === 'rush' ? 40 : special === 'pounce' ? 80 : 26;
    const { states } = useSpecial(arena(special, [reach]), (tick, s) =>
      [press('P2', fighter(s, 'P2').guardFrames || tick < at ? {} : { punch: true, jump: true })], 70);
    const from = states.findIndex(s => isGuarding(fighter(s, 'P2')));
    const until = states.findIndex((s, i) => i > from && !isGuarding(fighter(s, 'P2')));
    const guarded = states.slice(from, until);
    // The move made contact while the guard was up, and cost nothing then.
    expect(guarded.some(s => fighter(s, 'P1').hitTargets.includes('P2'))).toBe(true);
    for (const state of guarded) {
      expect(state.events.filter(event => event.type === 'HitLanded')).toEqual([]);
      expect(fighter(state, 'P2').health).toBe(100);
      expect(fighter(state, 'P2').dazeFrames).toBeUndefined();
    }
  });

  it.each(SPECIAL_MOVES)('%s spares downed, protected and teammate fighters', special => {
    const start = arena(special, [26, 40, -20]);
    Object.assign(fighter(start, 'P2'), { downTicks: 72 });
    Object.assign(fighter(start, 'P3'), { protection: 200 });
    fighter(start, 'P1').team = 'players';
    fighter(start, 'P4').team = 'players';
    const { states } = useSpecial(start, () => [], 60);
    for (const id of ['P2', 'P3', 'P4']) expect(hitsOn(states, id), id).toHaveLength(0);
  });

  it.each(SPECIAL_MOVES)('%s neither floors nor dazes the boss', special => {
    const start = createState({
      ids: ['P1', 'P2'], phase: 'fighting', mode: 'wave', teams: { P1: 'players', P2: 'enemies' },
      specials: { P1: special, P2: special }, items: false,
    });
    // Wave enemies never get a special.
    expect(fighter(start, 'P2').special).toBeUndefined();
    Object.assign(fighter(start, 'P1'), { x: 150, y: 164, facing: 1 });
    Object.assign(fighter(start, 'P2'), { x: special === 'pounce' ? 230 : 176, y: 164, enemy: 'boss', health: 150 });
    const { states } = useSpecial(start, () => [], 60);
    expect(hitsOn(states, 'P2').length).toBeGreaterThan(0);
    for (const state of states) {
      expect(fighter(state, 'P2').downTicks).toBeUndefined();
      expect(fighter(state, 'P2').dazeFrames).toBeUndefined();
    }
  });

  it('a hit during the wind-up cancels the move and the charge stays spent', () => {
    const { state, states } = useSpecial(arena('quake', [30]), tick => [press('P2', { punch: tick === 2 })], 60);
    expect(hitsOn(states, 'P1')).toHaveLength(1);
    expect(hitsOn(states, 'P2')).toHaveLength(0);
    expect(fighter(state, 'P1').specialCooldown).toBeGreaterThan(0);
  });

  it('cannot lock a fighter down: repeated moves leave time to act', () => {
    // Every special as often as its charge allows, against a fighter who only tries to walk away.
    for (const special of SPECIAL_MOVES) {
      let locked = 0;
      let longest = 0;
      let state = arena(special, [30]);
      for (let tick = 0; tick < 1200; tick++) {
        const self = fighter(state, 'P1'), other = fighter(state, 'P2');
        const facing = other.x >= self.x ? 1 : -1;
        state = step(state, [isSpecialReady(self) && tick % 2 === 0 ? chord('P1') : press('P1', { moveX: facing }), idle('P2')]);
        const p2 = fighter(state, 'P2');
        locked = p2.koTimer ? 0 : p2.downTicks || p2.hitstun || (p2.dazeFrames ?? 0) > DAZE_IMMUNITY_TICKS ? locked + 1 : 0;
        longest = Math.max(longest, locked);
      }
      expect(longest, special).toBeLessThanOrEqual(100);
    }
  });
});

describe('snapshot and prediction', () => {
  const encode = (state: GameState) => encodeStateSnapshot({ version: SNAPSHOT_VERSION, state });

  it.each(SPECIAL_MOVES)('%s survives a snapshot on every tick', special => {
    for (const state of useSpecial(arena(special, [special === 'pounce' ? 80 : 30]), () => [], 80).states) {
      expect(decodeStateSnapshot(encode(state)).state).toEqual(JSON.parse(JSON.stringify(state)));
    }
  });

  it('rejects impossible special states', () => {
    const base = arena('spin');
    const broken: Array<Partial<Fighter>> = [
      { special: 'kick' as SpecialMove },
      { specialCooldown: SPECIAL_COOLDOWN_TICKS + 1 },
      { dazeFrames: WHISTLE_DAZE_TICKS + DAZE_IMMUNITY_TICKS + 1 },
      { attackMove: 'rush', attackFrames: 1 },
      { special: undefined, specialCooldown: 10 },
      { dazeFrames: DAZE_IMMUNITY_TICKS + 1, attackMove: 'kick', attackFrames: 1 },
    ];
    for (const change of broken) {
      const state = structuredClone(base);
      Object.assign(fighter(state, 'P1'), change);
      if (change.special === undefined && 'special' in change) delete fighter(state, 'P1').special;
      expect(() => encode(state), JSON.stringify(change)).toThrow();
    }
  });

  it('predicts the own charge exactly as the server runs it', () => {
    const base = arena('rush', [200]);
    const inputFor = (tick: number) => (tick === 0 ? chord('P1') : idle('P1'));
    const path = predictOwnPath(base, 'P1', inputFor, 70);
    const server = run(base, 70, tick => [inputFor(tick)]).states;
    expect(path.map(p => p.x)).toEqual(server.map(s => fighter(s, 'P1').x));
  });
});

describe('bots', () => {
  it('use a ready special and leave a charging one alone', () => {
    const state = createState({ ids: ['P1', 'P2'], phase: 'fighting', specials: { P1: 'quake' }, items: false });
    Object.assign(fighter(state, 'P1'), { x: 150, y: 164, facing: 1 });
    Object.assign(fighter(state, 'P2'), { x: 180, y: 164, facing: -1 });
    const uses = (s: GameState) => Array.from({ length: 240 }, (_, tick) => botInput({ ...s, tick }, 'P1', 1))
      .filter(input => input.kick && input.jump).length;
    expect(uses(state)).toBeGreaterThan(0);
    fighter(state, 'P1').specialCooldown = 200;
    expect(uses(state)).toBe(0);
  });

  it('use all eight moves in a bot match and land them', () => {
    const ids = [...LOOK_IDS];
    let state = createState({
      ids, archetypes: lookArchetypes(ids, id => id), specials: lookSpecials(ids, id => id),
    });
    const used = new Set<string>(), landed = new Set<string>();
    for (let tick = 0; tick < COUNTDOWN_TICKS + MATCH_TICKS && state.phase !== 'results'; tick++) {
      state = step(state, botInputs(state, ids, 7));
      for (const f of state.fighters) if (f.special && f.attackMove === f.special) used.add(f.special);
      for (const event of state.events) if (event.type === 'HitLanded') landed.add(event.move!);
    }
    for (const special of SPECIAL_MOVES) {
      expect(used, special).toContain(special);
      expect(landed, special).toContain(special);
    }
  });
});
