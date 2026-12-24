import { describe, expect, it } from 'vitest';
import { decodeStateSnapshot, encodeStateSnapshot } from '../src/game/protocol/stateSnapshot';
import { stateSnapshotFingerprint } from '../src/game/protocol/fingerprint';
import { verifyReplay, type ReplayRecord } from '../src/game/protocol/replay';
import type { InputFrame } from '../src/game/protocol/inputFrame';
import { LOOK_ARCHETYPES, LOOK_IDS } from '../src/game/session/playerIdentity';
import { ARCHETYPES, ARCHETYPE_IDS, type ArchetypeId } from '../src/game/simulation/archetypes';
import { FIGHTER_SPEED, KNOCKBACK_PX, MOVES, createState, step } from '../src/game/simulation/step';
import type { GameState, PlayerInput } from '../src/game/simulation/types';

/** Two fighters face to face on one depth line, `gap` px apart. */
function duel(a: ArchetypeId, b: ArchetypeId, gap: number): GameState {
  const state = createState({ ids: ['P1', 'P2'], phase: 'fighting', archetypes: { P1: a, P2: b } });
  Object.assign(state.fighters[0]!, { x: 100, y: 160, facing: 1 });
  Object.assign(state.fighters[1]!, { x: 100 + gap, y: 160, facing: -1 });
  return state;
}

const idle = (playerId: string): PlayerInput => ({ playerId, moveX: 0, moveY: 0, jump: false });

/** P1 presses `button` once; returns the state after the move and its slide have finished. */
function strike(state: GameState, button: 'punch' | 'kick', ticks = 40): GameState {
  let next = step(state, [{ ...idle('P1'), [button]: true }, idle('P2')]);
  for (let tick = 0; tick < ticks; tick++) next = step(next, [idle('P1'), idle('P2')]);
  return next;
}

describe('fighter archetype data', () => {
  it('has the four approved types with a neutral balanced one', () => {
    expect([...ARCHETYPE_IDS]).toEqual(['balanced', 'fast', 'heavy', 'reach']);
    expect(ARCHETYPES.balanced).toEqual({ speedPct: 100, damagePct: 100, knockbackPct: 100, reachPx: 0 });
  });

  it('keeps every difference moderate', () => {
    for (const stats of Object.values(ARCHETYPES)) {
      expect(Math.abs(stats.speedPct - 100)).toBeLessThanOrEqual(15);
      expect(Math.abs(stats.damagePct - 100)).toBeLessThanOrEqual(20);
      expect(Math.abs(stats.knockbackPct - 100)).toBeLessThanOrEqual(35);
      expect(Math.abs(stats.reachPx)).toBeLessThanOrEqual(6);
    }
  });

  it('gives each of the eight looks a type, two looks each', () => {
    expect(Object.keys(LOOK_ARCHETYPES)).toEqual([...LOOK_IDS]);
    for (const id of ARCHETYPE_IDS) {
      expect(Object.values(LOOK_ARCHETYPES).filter(type => type === id)).toHaveLength(2);
    }
  });
});

describe('archetypes in the match configuration', () => {
  it('stores the type on the fighter and omits balanced', () => {
    const state = createState({ ids: ['P1', 'P2', 'P3'], archetypes: { P1: 'reach', P2: 'balanced' } });
    expect(state.fighters.map(fighter => fighter.archetype)).toEqual(['reach', undefined, undefined]);
    expect(Object.keys(state.fighters[1]!)).not.toContain('archetype');
  });

  it('leaves a match without types byte-identical', () => {
    const plain = createState({ ids: ['P1', 'P2'] });
    const balanced = createState({ ids: ['P1', 'P2'], archetypes: { P1: 'balanced', P2: 'balanced' } });
    expect(JSON.stringify(balanced)).toBe(JSON.stringify(plain));
  });

  it('rejects an unknown player or type', () => {
    expect(() => createState({ ids: ['P1'], archetypes: { P2: 'fast' } })).toThrow();
    expect(() => createState({ ids: ['P1'], archetypes: { P1: 'giant' as ArchetypeId } })).toThrow();
    expect(() => createState({ ids: ['P1'], archetypes: { P1: 'toString' as ArchetypeId } })).toThrow();
  });
});

describe('archetype effects', () => {
  it('moves at the speed of the type', () => {
    for (const id of ARCHETYPE_IDS) {
      const state = duel(id, 'balanced', 120);
      const next = step(state, [{ ...idle('P1'), moveX: 1 }, idle('P2')]);
      expect(next.fighters[0]!.x - 100).toBeCloseTo(FIGHTER_SPEED * ARCHETYPES[id].speedPct / 100, 9);
    }
    expect(ARCHETYPES.fast.speedPct).toBeGreaterThan(100);
    expect(ARCHETYPES.heavy.speedPct).toBeLessThan(100);
  });

  it('scales the damage of its own strikes in whole health points', () => {
    for (const id of ARCHETYPE_IDS) {
      const next = strike(duel(id, 'balanced', 20), 'kick');
      expect(next.fighters[1]!.health).toBe(100 - Math.round(MOVES.kick.damage * ARCHETYPES[id].damagePct / 100));
      expect(Number.isInteger(next.fighters[1]!.health)).toBe(true);
    }
    expect(ARCHETYPES.heavy.damagePct).toBeGreaterThan(100);
  });

  it('keeps thrown items at their own damage', () => {
    const state = duel('heavy', 'balanced', 60);
    state.objects = [{ id: 'O1', kind: 'bottle', x: 100, y: 160, z: 12, state: 'held', holder: 'P1', expiresAt: 900 }];
    const next = strike(state, 'punch');
    expect(next.fighters[1]!.health).toBe(80);
  });

  it('pushes the target by its own resistance', () => {
    for (const id of ARCHETYPE_IDS) {
      const next = strike(duel('balanced', id, 20), 'kick');
      expect(next.fighters[1]!.x - 120).toBeCloseTo(KNOCKBACK_PX.kick * ARCHETYPES[id].knockbackPct / 100, 9);
    }
    expect(ARCHETYPES.heavy.knockbackPct).toBeLessThan(100);
  });

  it('strikes as far as the type reaches', () => {
    for (const id of ARCHETYPE_IDS) {
      const reach = MOVES.punch.reach + ARCHETYPES[id].reachPx;
      expect(strike(duel(id, 'balanced', reach), 'punch').fighters[1]!.health).toBeLessThan(100);
      expect(strike(duel(id, 'balanced', reach + 1), 'punch').fighters[1]!.health).toBe(100);
    }
    expect(ARCHETYPES.reach.reachPx).toBeGreaterThan(0);
  });

  it('never lets the wind-up of an item throw strike with the extra reach', () => {
    const state = duel('reach', 'balanced', 3);
    state.objects = [{ id: 'O1', kind: 'bottle', x: 100, y: 160, z: 12, state: 'held', holder: 'P1', expiresAt: 900 }];
    let next = step(state, [{ ...idle('P1'), punch: true }, idle('P2')]);
    while (next.objects?.[0]?.state === 'held') {
      next = step(next, [idle('P1'), idle('P2')]);
      expect(next.events.filter(event => event.type === 'HitLanded' && event.move === 'toss')).toEqual([]);
    }
  });
});

describe('archetypes in snapshots and replays', () => {
  const typed = () => createState({
    ids: ['P1', 'P2', 'P3', 'P4'], phase: 'fighting',
    archetypes: { P1: 'reach', P2: 'balanced', P3: 'heavy', P4: 'fast' },
  });

  it('round-trips the types', () => {
    const state = typed();
    const restored = decodeStateSnapshot(encodeStateSnapshot({ version: 1, state })).state;
    expect(restored.fighters.map(fighter => fighter.archetype)).toEqual(['reach', undefined, 'heavy', 'fast']);
    expect(restored).toEqual(state);
  });

  it('rejects a type the simulation cannot write', () => {
    for (const archetype of ['balanced', 'giant', '', 7, null]) {
      const state = typed();
      Object.assign(state.fighters[0]!, { archetype });
      expect(() => encodeStateSnapshot({ version: 1, state })).toThrow();
    }
  });

  it('replays a typed match to the same state and not without the types', () => {
    const initial = typed();
    const frames: InputFrame[] = [];
    let state = initial;
    for (let tick = 0; tick < 90; tick++) {
      const inputs: PlayerInput[] = state.fighters.map((fighter, index) => ({
        playerId: fighter.id, moveX: index % 2 ? -1 : 1, moveY: 0, jump: false, punch: tick % 30 === 0,
      }));
      frames.push({ version: 1, tick: state.tick, inputs });
      state = step(state, inputs);
    }
    const record: ReplayRecord = {
      version: 1, initial: { version: 1, state: initial }, frames,
      checkpoints: [{ tick: state.tick, fingerprint: stateSnapshotFingerprint({ version: 1, state }) }],
    };
    expect(verifyReplay(record).final.state).toEqual(state);
    const untyped = createState({ ids: ['P1', 'P2', 'P3', 'P4'], phase: 'fighting' });
    expect(() => verifyReplay({ ...record, initial: { version: 1, state: untyped } })).toThrow(/mismatch/);
  });
});
