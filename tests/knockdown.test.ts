import { describe, expect, it } from 'vitest';
import {
  HITSTUN_TICKS, KNOCKDOWN_MOVES, KNOCKDOWN_PROTECTION_TICKS, KNOCKDOWN_TICKS, KNOCKBACK_PX, MOVES,
  createState, step, type MatchSetup,
} from '../src/game/simulation/step';
import { decodeStateSnapshot, encodeStateSnapshot, parseStateSnapshot } from '../src/game/protocol/stateSnapshot';
import { botInput, botInputs } from '../src/game/input/botPolicy';
import { knockdownTag } from '../src/game/presentation/knockdownPose';
import { ARENA_RULES } from '../src/game/simulation/arenas';
import { ZONE_DAMAGE_INTERVAL_TICKS } from '../src/game/simulation/zone';
import { ITEM_DROP_BLOCK_TICKS } from '../src/game/simulation/items';
import type { Fighter, GameState, Move, PlayerInput, SimObject } from '../src/game/simulation/types';

const neutral = (playerId: string): PlayerInput => ({ playerId, moveX: 0, moveY: 0, jump: false });
const fighter = (state: GameState, id: string): Fighter => state.fighters.find(f => f.id === id)!;
const patch = (state: GameState, id: string, changes: Partial<Fighter>): GameState => ({
  ...state, fighters: state.fighters.map(f => f.id === id ? { ...f, ...changes } : f),
});
const attacking = (move: Move): Partial<Fighter> => {
  const frames = MOVES[move].active + MOVES[move].recovery;
  return { attackMove: move, attackFrames: frames, attackCooldown: frames, hitTargets: [] };
};

/** P1 at x=100 is in the first active frame of `move`; P2 stands in reach. */
function hitState(move: Move, target: Partial<Fighter> = {}, setup: MatchSetup = {}): GameState {
  let state = createState(['P1', 'P2'], 'fighting', setup);
  state = patch(state, 'P1', { x: 100, y: 150, facing: 1, ...attacking(move) });
  return patch(state, 'P2', { x: 120, y: 150, facing: -1, ...target });
}

function run(state: GameState, ticks: number, inputs: PlayerInput[] = []): GameState {
  let next = state;
  for (let tick = 0; tick < ticks; tick++) next = step(next, inputs);
  return next;
}

/** Step until `id` is standing again; returns the state and the unfrozen ticks it took. */
function untilUp(state: GameState, id: string, inputs: PlayerInput[] = []): { state: GameState; live: number } {
  let next = state, live = 0;
  for (let tick = 0; tick < 400 && fighter(next, id).downTicks; tick++) {
    if (!next.hitStopTicks) live++;
    next = step(next, inputs);
  }
  return { state: next, live };
}

const knockedDown = (setup: MatchSetup = {}): GameState => step(hitState('jumpkick', {}, setup), []);

const flying = (x: number, holder = 'P1'): SimObject =>
  ({ id: 'O1', kind: 'bottle', x, y: 150, z: 12, state: 'airborne', holder, vx: 3, vz: 0 });
const held = (holder: string, x = 120): SimObject =>
  ({ id: 'O2', kind: 'bottle', x, y: 150, z: 12, state: 'held', holder });

describe('knockdown triggers', () => {
  it('keeps the triggers and timings as data', () => {
    expect(KNOCKDOWN_MOVES).toEqual(
      { punch: false, kick: false, jumpkick: true, throw: true, swing: false, toss: false, poke: false, sweep: true, heave: false,
        spin: false, pounce: true, quake: true, staff: false, whistle: false, handbag: false, slide: true, rush: false });
    expect(KNOCKDOWN_TICKS).toBe(72);
    expect(KNOCKDOWN_PROTECTION_TICKS).toBe(30);
  });

  it('knocks down with a jump kick, keeping its damage and push', () => {
    const state = step(hitState('jumpkick', attacking('punch')), []);
    const target = fighter(state, 'P2');
    expect(target).toMatchObject({ health: 80, downTicks: KNOCKDOWN_TICKS, attackMove: null, attackFrames: 0 });
    expect(target.knockback).toBe(KNOCKBACK_PX.jumpkick);
    expect(target.hitstun).toBe(HITSTUN_TICKS);
    expect(state.events.map(event => event.type)).toContain('HitLanded');
    expect(run(state, 20).fighters[1].x).toBeCloseTo(120 + KNOCKBACK_PX.jumpkick, 10);
  });

  it.each(['punch', 'kick'] as const)('only staggers with a %s', move => {
    const state = step(hitState(move), []);
    expect(fighter(state, 'P2').hitstun).toBe(HITSTUN_TICKS);
    expect(fighter(state, 'P2').downTicks).toBeUndefined();
  });

  it('knocks down with a thrown item', () => {
    let state: GameState = { ...createState(['P1', 'P2'], 'fighting'), objects: [flying(117)] };
    state = patch(patch(state, 'P1', { x: 60, y: 150 }), 'P2', { x: 120, y: 150 });
    state = step(state, []);
    expect(fighter(state, 'P2')).toMatchObject({ health: 80, downTicks: KNOCKDOWN_TICKS });
  });

  it('treats a lethal hit as a knockout, not a knockdown', () => {
    const state = step(hitState('jumpkick', { health: 20 }), []);
    expect(fighter(state, 'P2')).toMatchObject({ health: 0, koTimer: 180 });
    expect(fighter(state, 'P2').downTicks).toBeUndefined();
    const lms = step(hitState('jumpkick', { health: 20 }, { mode: 'last-man-standing' }), []);
    expect(fighter(lms, 'P2').eliminated).toBe(true);
    expect(fighter(lms, 'P2').downTicks).toBeUndefined();
  });

  it('works in every mode and arena', () => {
    const setups: MatchSetup[] = [
      {}, { mode: 'last-man-standing' }, { mode: 'deathmatch' },
      { mode: 'wave', teams: { P1: 'players', P2: 'enemies' } }, { arena: 'kkauppa' }, { arena: 'mesku' },
    ];
    for (const setup of setups) {
      const state = knockedDown(setup);
      expect(fighter(state, 'P2').downTicks, JSON.stringify(setup)).toBe(KNOCKDOWN_TICKS);
      expect(untilUp(state, 'P2').state.fighters[1].protection, JSON.stringify(setup)).toBe(KNOCKDOWN_PROTECTION_TICKS);
    }
  });

  it('lets every hit captured on the same tick land, like a simultaneous knockout', () => {
    let state = createState(['P1', 'P2', 'P3'], 'fighting');
    state = patch(state, 'P1', { x: 100, y: 150, facing: 1, ...attacking('jumpkick') });
    state = patch(state, 'P2', { x: 120, y: 150 });
    state = patch(state, 'P3', { x: 140, y: 150, facing: -1, ...attacking('punch') });
    state = step(state, []);
    expect(fighter(state, 'P2')).toMatchObject({ health: 70, downTicks: KNOCKDOWN_TICKS });
  });
});

describe('knocked down fighter', () => {
  it.each(['punch', 'kick', 'jumpkick'] as const)('takes no damage from a %s', move => {
    let state = run(knockedDown(), 20);
    const before = fighter(state, 'P2');
    state = patch(state, 'P1', { x: before.x - 20, facing: 1, ...attacking(move) });
    state = step(state, []);
    expect(fighter(state, 'P2')).toMatchObject({ health: before.health, hitsReceived: before.hitsReceived });
    expect(state.events).toEqual([]);
  });

  it('lets a thrown item pass over', () => {
    let state = run(knockedDown(), 20);
    const before = fighter(state, 'P2');
    state = step({ ...state, objects: [flying(before.x - 3)] }, []);
    expect(fighter(state, 'P2').health).toBe(before.health);
    expect(state.objects?.[0]).toMatchObject({ state: 'airborne' });
  });

  it('takes no damage from the shrinking zone or the shelf hazard', () => {
    let zone = createState(['P1', 'P2'], 'fighting', { mode: 'deathmatch' });
    // Last zone damage tick of a long match: the platform is at its smallest.
    zone = { ...zone, tick: ZONE_DAMAGE_INTERVAL_TICKS * 1000 - 1 };
    zone = patch(zone, 'P2', { x: 16, downTicks: 30 });
    zone = patch(zone, 'P1', { x: 16 });
    const after = step(zone, []);
    expect(fighter(after, 'P1').health).toBeLessThan(100);
    expect(fighter(after, 'P2').health).toBe(100);

    let shelf = createState(['P1', 'P2'], 'fighting', { arena: 'kkauppa' });
    const hazard = ARENA_RULES.kkauppa.hazard!;
    shelf = { ...shelf, tick: hazard.periodTicks - hazard.activeTicks - 1 };
    shelf = patch(patch(shelf, 'P1', { y: 130 }), 'P2', { y: 130, downTicks: 72 });
    const later = run(shelf, 60);
    expect(fighter(later, 'P1').health).toBeLessThan(100);
    expect(fighter(later, 'P2').health).toBe(100);
  });

  it('cannot move, jump, attack or grab, and a held button does not fire on getting up', () => {
    const mash: PlayerInput = { ...neutral('P2'), moveX: 1, moveY: 1, jump: true, punch: true, grab: true };
    let state: GameState = { ...run(knockedDown(), 20), objects: [{ id: 'O1', kind: 'bottle', x: 126, y: 150, z: 0, state: 'ground' }] };
    state = patch(state, 'P1', { x: 40 });
    const before = fighter(state, 'P2');
    const down = run(state, 30, [mash]);
    expect(fighter(down, 'P2')).toMatchObject({ x: before.x, y: before.y, z: 0, attackMove: null });
    expect(down.objects?.[0]).toMatchObject({ state: 'ground' });
    const up = untilUp(down, 'P2', [mash]).state;
    const after = step(up, [mash]);
    expect(fighter(after, 'P2').attackMove).toBeNull();
    expect(fighter(after, 'P2').z).toBe(0);
    expect(fighter(after, 'P2').x).toBeGreaterThan(before.x);
  });

  it('gets up after 72 live ticks, then is briefly protected', () => {
    const { state, live } = untilUp(knockedDown(), 'P2');
    expect(live).toBe(KNOCKDOWN_TICKS);
    expect(fighter(state, 'P2').protection).toBe(KNOCKDOWN_PROTECTION_TICKS);
    expect('downTicks' in fighter(state, 'P2')).toBe(false);

    const strike = (from: GameState): GameState =>
      step(patch(from, 'P1', { x: fighter(from, 'P2').x - 20, y: fighter(from, 'P2').y, facing: 1, ...attacking('jumpkick') }), []);
    expect(fighter(strike(state), 'P2').health).toBe(80);
    const open = run(patch(state, 'P1', { x: 40 }), KNOCKDOWN_PROTECTION_TICKS);
    expect(fighter(open, 'P2').protection).toBe(0);
    expect(fighter(strike(open), 'P2')).toMatchObject({ health: 60, downTicks: KNOCKDOWN_TICKS });
  });

  it('gives up the protection by attacking', () => {
    const { state } = untilUp(knockedDown(), 'P2');
    const attacked = step(state, [{ ...neutral('P2'), punch: true }]);
    expect(fighter(attacked, 'P2').protection).toBe(0);
  });

  it('falls out of the air first and counts the time only on the ground', () => {
    const airborne = step(hitState('jumpkick', { z: 25, vz: 3 }), []);
    expect(fighter(airborne, 'P2').vz).toBeLessThanOrEqual(0);
    const { state, live } = untilUp(airborne, 'P2');
    expect(live).toBeGreaterThan(KNOCKDOWN_TICKS);
    expect(fighter(state, 'P2').z).toBe(0);
  });

  it('drops the held item where it falls', () => {
    const state = step({ ...hitState('jumpkick'), objects: [held('P2')] }, []);
    expect(state.objects).toEqual([{ id: 'O2', kind: 'bottle', x: 120, y: 150, z: 0, state: 'ground',
      blockedFor: 'P2', blockedUntil: state.tick + ITEM_DROP_BLOCK_TICKS }]);
  });
});

describe('knockdown snapshots', () => {
  it('round-trips a downed fighter and replays identically from it', () => {
    const state = run(knockedDown(), 10);
    const restored = decodeStateSnapshot(encodeStateSnapshot({ version: 1, state })).state;
    expect(fighter(restored, 'P2').downTicks).toBe(fighter(state, 'P2').downTicks);
    expect(run(restored, 120)).toEqual(run(state, 120));
  });

  it('keeps standing fighters on their previous bytes', () => {
    const state = createState(['P1', 'P2'], 'fighting');
    const zero = patch(state, 'P1', { downTicks: 0 });
    expect(encodeStateSnapshot({ version: 1, state })).not.toContain('"downTicks"');
    expect(encodeStateSnapshot({ version: 1, state: zero })).toBe(encodeStateSnapshot({ version: 1, state }));
    expect('downTicks' in fighter(step(zero, []), 'P1')).toBe(false);
  });

  it('rejects values and combinations the simulation cannot produce', () => {
    const state = createState(['P1', 'P2'], 'fighting');
    const bad: Partial<Fighter>[] = [
      { downTicks: KNOCKDOWN_TICKS + 1 }, { downTicks: -1 }, { downTicks: 1.5 },
      { downTicks: 10, health: 0, koTimer: 100 }, { downTicks: 10, koTimer: 100 },
      { downTicks: 10, ...attacking('punch') },
    ];
    for (const changes of bad) {
      expect(() => parseStateSnapshot({ version: 1, state: patch(state, 'P1', changes) }), JSON.stringify(changes)).toThrow();
    }
  });
});

describe('knockdown bots', () => {
  it('stays neutral while knocked down', () => {
    const state = patch(createState(['P1', 'P2'], 'fighting'), 'P2', { downTicks: 40 });
    expect(botInput(state, 'P2', 1)).toEqual(neutral('P2'));
  });

  it('turns to a standing opponent and never attacks a grounded one', () => {
    let state = createState(['P1', 'P2', 'P3'], 'fighting');
    state = patch(state, 'P1', { x: 100, y: 150, facing: 1 });
    // Grab immune: a body a bot may not pick up is simply left alone.
    state = patch(state, 'P2', { x: 120, y: 150, downTicks: 40, grabImmunity: 100 });
    state = patch(state, 'P3', { x: 300, y: 150 });
    for (let tick = 0; tick < 120; tick++) {
      expect(botInput({ ...state, tick }, 'P1', 7).moveX).toBe(1);
    }
    const alone = { ...state, fighters: state.fighters.slice(0, 2) };
    for (let tick = 0; tick < 120; tick++) {
      const input = botInput({ ...alone, tick }, 'P1', 7);
      expect([input.punch, input.kick, input.jumpkick].some(Boolean)).toBe(false);
    }
  });

  it('knocks each other down and gets up in a deterministic bot match', () => {
    const play = () => {
      const ids = ['P1', 'P2', 'P3', 'P4'];
      let state = createState(ids, 'fighting');
      let falls = 0, rises = 0;
      for (let tick = 0; tick < 3600; tick++) {
        const next = step(state, botInputs(state, ids, 11));
        next.fighters.forEach((f, index) => {
          const before = state.fighters[index].downTicks;
          if (!before && f.downTicks) falls++;
          if (before && !f.downTicks) rises++;
        });
        state = next;
        if (tick % 200 === 0) encodeStateSnapshot({ version: 1, state });
      }
      return { falls, rises, bytes: encodeStateSnapshot({ version: 1, state }) };
    };
    const first = play();
    expect(first.falls).toBeGreaterThan(0);
    expect(first.rises).toBeGreaterThan(0);
    expect(play()).toEqual(first);
  });
});

describe('knockdown pose tags', () => {
  const base = createState(['P1'], 'fighting').fighters[0];
  it('names the fall, the lying time and the get-up', () => {
    expect(knockdownTag(base)).toBeUndefined();
    expect(knockdownTag({ ...base, downTicks: KNOCKDOWN_TICKS })).toBe('knockdown');
    expect(knockdownTag({ ...base, downTicks: 40 })).toBe('down');
    expect(knockdownTag({ ...base, downTicks: 40, z: 5 })).toBe('knockdown');
    expect(knockdownTag({ ...base, downTicks: 10 })).toBe('getup');
  });
});
