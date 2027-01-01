import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { botInput, botInputs } from '../src/game/input/botPolicy';
import { decodeStateSnapshot, encodeStateSnapshot, parseStateSnapshot } from '../src/game/protocol/stateSnapshot';
import { CUE_SOUNDS } from '../src/game/presentation/audio/soundBank';
import { cueForGameEvent } from '../src/game/presentation/audio/cueBridge';
import { itemTransitions, rememberItems } from '../src/game/presentation/itemTransitions';
import { knockdownProgress, knockdownTag, strikePose } from '../src/game/presentation/knockdownPose';
import { parseSpriteSheet } from '../src/game/presentation/spriteSheet';
import { ARENA_RULE_IDS, arenaRules } from '../src/game/simulation/arenas';
import { ITEM_KINDS, ITEM_LIFETIME_TICKS, ITEM_RULES, throwMoveOf } from '../src/game/simulation/items';
import { FIGHTER_SPEED, KNOCKDOWN_MOVES, KNOCKBACK_PX, MOVES, createState, step, type MatchSetup } from '../src/game/simulation/step';
import type { ArenaId, Fighter, GameState, ObjectKind, PlayerInput, SimObject } from '../src/game/simulation/types';
// @ts-expect-error The art tools are plain JavaScript without declarations.
import { decodePng } from '../scripts/art/pixelkit.mjs';

const neutral = (playerId: string): PlayerInput => ({ playerId, moveX: 0, moveY: 0, jump: false });
const press = (playerId: string, buttons: Partial<PlayerInput>): PlayerInput => ({ ...neutral(playerId), ...buttons });
const punch = () => press('P1', { punch: true });
const chord = () => press('P1', { punch: true, kick: true });
const fighter = (state: GameState, id: string): Fighter => state.fighters.find(f => f.id === id)!;
const patch = (state: GameState, id: string, changes: Partial<Fighter>): GameState => ({
  ...state, fighters: state.fighters.map(f => f.id === id ? { ...f, ...changes } : f),
});
const held = (kind: ObjectKind, over: Partial<SimObject> = {}): SimObject =>
  ({ id: 'O1', kind, x: 100, y: 150, z: 12, state: 'held', holder: 'P1', expiresAt: ITEM_LIFETIME_TICKS, ...over });
const ground = (kind: ObjectKind, over: Partial<SimObject> = {}): SimObject =>
  ({ id: 'O1', kind, x: 100, y: 150, z: 0, state: 'ground', ...over });

/** P1 at x=100 facing right; P2 (and P3) `gap` px ahead, facing back. */
function duel(objects: SimObject[], gap = 120, ids = ['P1', 'P2'], setup: MatchSetup = {}): GameState {
  let state = createState(ids, 'fighting', setup);
  ids.forEach((id, index) => { state = patch(state, id, { x: index ? 100 + gap : 100, y: 150, facing: index ? -1 : 1 }); });
  return objects.length ? { ...state, objects } : state;
}
function run(state: GameState, ticks: number, first: PlayerInput[] = []): GameState {
  let next = step(state, first);
  for (let tick = 1; tick < ticks; tick++) next = step(next, []);
  return next;
}
const moveTicks = (move: keyof typeof MOVES) => MOVES[move].startup + MOVES[move].active + MOVES[move].recovery;

const NEW_KINDS = ['umbrella', 'broom', 'chair', 'crate'] as const;

describe('item data', () => {
  it('lists every value of every item', () => {
    expect(ITEM_KINDS).toEqual(['bottle', 'racket', 'umbrella', 'broom', 'chair', 'crate']);
    const table = Object.fromEntries(ITEM_KINDS.map(kind => {
      const rule = ITEM_RULES[kind];
      return [kind, [rule.use, rule.move, rule.throwDamage, rule.throwPoints, rule.carrySpeedPct]];
    }));
    expect(table).toEqual({
      bottle: ['toss', 'toss', 20, 200, 100],
      racket: ['swing', 'swing', 14, 140, 100],
      umbrella: ['swing', 'poke', 10, 100, 100],
      broom: ['swing', 'sweep', 14, 140, 92],
      chair: ['toss', 'heave', 28, 280, 85],
      crate: ['toss', 'toss', 14, 140, 90],
    });
  });

  it('feels different in reach, slowness and power', () => {
    // The umbrella reaches farthest and hurts least.
    expect(MOVES.poke.reach).toBeGreaterThan(MOVES.swing.reach);
    expect(MOVES.poke.damage).toBeLessThan(MOVES.punch.damage);
    expect(MOVES.poke.depth).toBeLessThan(MOVES.punch.depth);
    // The broom is the slowest and widest strike and the only item strike that fells.
    expect(moveTicks('sweep')).toBeGreaterThan(moveTicks('swing') * 1.5);
    expect(MOVES.sweep.damage).toBeGreaterThan(MOVES.swing.damage);
    expect(MOVES.sweep.depth).toBeGreaterThan(MOVES.swing.depth * 1.5);
    expect(KNOCKDOWN_MOVES).toMatchObject({ poke: false, sweep: true, swing: false, heave: false });
    expect(KNOCKBACK_PX.poke).toBeGreaterThan(KNOCKBACK_PX.kick);
    // A chair takes more than twice as long to get off as a bottle.
    expect(MOVES.heave.startup).toBeGreaterThan(MOVES.toss.startup * 2);
  });

  it('throws the melee items with the common wind-up and the heavy ones with their own', () => {
    expect(ITEM_KINDS.map(throwMoveOf)).toEqual(['toss', 'toss', 'toss', 'toss', 'heave', 'toss']);
  });
});

describe('new melee items', () => {
  it('pokes with the umbrella where a kick cannot reach', () => {
    const gap = MOVES.kick.reach + 10;
    const kicked = run(duel([], gap), 30, [press('P1', { kick: true })]);
    expect(fighter(kicked, 'P2').health).toBe(100);
    const poked = run(duel([held('umbrella')], gap), 30, [punch()]);
    expect(fighter(poked, 'P2').health).toBe(100 - MOVES.poke.damage);
    expect(fighter(poked, 'P2').downTicks).toBeUndefined();
    expect(fighter(poked, 'P2').x).toBeCloseTo(100 + gap + KNOCKBACK_PX.poke, 6);
    // Narrow: a step aside in depth is enough.
    const aside = patch(duel([held('umbrella')], gap), 'P2', { y: 150 + MOVES.poke.depth + 1 });
    expect(fighter(run(aside, 30, [punch()]), 'P2').health).toBe(100);
  });

  it('sweeps with the broom: late, wide, felling, and a jump clears it', () => {
    const aside = patch(duel([held('broom')], 40), 'P2', { y: 150 + MOVES.sweep.depth });
    let state = step(aside, [punch()]);
    expect(fighter(state, 'P1').attackMove).toBe('sweep');
    state = run(state, MOVES.sweep.startup - 1);
    expect(fighter(state, 'P2').health).toBe(100);
    state = run(state, 2);
    expect(fighter(state, 'P2').health).toBe(100 - MOVES.sweep.damage);
    expect(fighter(state, 'P2').downTicks).toBeGreaterThan(0);
    const jumping = patch(duel([held('broom')], 40), 'P2', { z: MOVES.sweep.height + 40, vz: 0 });
    let above = step(jumping, [punch()]);
    for (let tick = 0; tick < moveTicks('sweep'); tick++) {
      above = step(patch(above, 'P2', { z: MOVES.sweep.height + 4, vz: 0 }), []);
    }
    expect(fighter(above, 'P2').health).toBe(100);
  });

  it.each(['umbrella', 'broom'] as const)('throws the %s with punch and kick', kind => {
    let state = step(duel([held(kind)], 30), [chord()]);
    expect(fighter(state, 'P1').attackMove).toBe('toss');
    state = run(state, MOVES.toss.startup + 1);
    expect(state.objects?.[0]?.state ?? 'gone').not.toBe('held');
    expect(fighter(state, 'P2').health).toBeLessThanOrEqual(100);
    state = run(state, 30);
    expect(fighter(state, 'P2').health).toBe(100 - ITEM_RULES[kind].throwDamage);
  });
});

describe('the chair', () => {
  it('leaves the hands only after a long heave and hits hard', () => {
    let state = step(duel([held('chair')], 30), [punch()]);
    expect(fighter(state, 'P1').attackMove).toBe('heave');
    state = run(state, MOVES.heave.startup - 2);
    expect(state.objects![0]!.state).toBe('held');
    state = run(state, 30);
    expect(fighter(state, 'P2').health).toBe(100 - ITEM_RULES.chair.throwDamage);
    expect(fighter(state, 'P2').downTicks).toBeGreaterThan(0);
    expect(state.objects).toBeUndefined();
  });

  it('is not stopped by a punch, but a felling hit ends it and the chair drops', () => {
    let state = step(duel([held('chair')], 20), [punch()]);
    state = step(state, [press('P2', { punch: true })]);
    state = run(state, MOVES.punch.startup + 1);
    expect(fighter(state, 'P1').health).toBe(100 - MOVES.punch.damage);
    expect(fighter(state, 'P1').attackMove).toBe('heave');
    state = run(state, MOVES.heave.startup + 30);
    expect(fighter(state, 'P2').health).toBeLessThan(100);

    let felled = step(patch(duel([held('chair')], 30), 'P2', { z: 8, vz: 1 }), [punch()]);
    felled = step(felled, [press('P2', { jumpkick: true })]);
    felled = run(felled, MOVES.jumpkick.startup + 3);
    expect(fighter(felled, 'P1').downTicks).toBeGreaterThan(0);
    expect(felled.objects![0]).toMatchObject({ kind: 'chair', state: 'ground' });
  });

  it('is the only item whose wind-up an ordinary hit does not stop', () => {
    expect(ITEM_KINDS.filter(kind => ITEM_RULES[kind].armoured)).toEqual(['chair']);
    let state = step(duel([held('bottle')], 20), [punch()]);
    state = step(state, [press('P2', { punch: true })]);
    state = run(state, MOVES.punch.startup + 1);
    expect(fighter(state, 'P1').attackMove).toBeNull();
    expect(state.objects![0]).toMatchObject({ state: 'held', holder: 'P1' });
  });

  it('slows whoever carries it', () => {
    const walk = (objects: SimObject[]) => fighter(step(duel(objects), [press('P1', { moveX: 1 })]), 'P1').x - 100;
    expect(walk([])).toBeCloseTo(FIGHTER_SPEED, 9);
    for (const kind of ITEM_KINDS) {
      expect(walk([held(kind)]), kind).toBeCloseTo(FIGHTER_SPEED * ITEM_RULES[kind].carrySpeedPct / 100, 9);
    }
  });
});

describe('the milk crate', () => {
  it('flies on through everyone it fells', () => {
    let state = duel([held('crate')], 30, ['P1', 'P2', 'P3']);
    state = patch(state, 'P3', { x: 160 });
    state = run(state, 40, [punch()]);
    for (const id of ['P2', 'P3']) expect(fighter(state, id).health, id).toBe(100 - ITEM_RULES.crate.throwDamage);
    expect(state.objects).toBeUndefined();
  });

  it('stops at a guard', () => {
    let state = duel([held('crate')], 30, ['P1', 'P2', 'P3']);
    state = patch(state, 'P3', { x: 160 });
    state = step(state, [punch()]);
    state = step(state, [press('P2', { punch: true, jump: true })]);
    state = run(state, 40);
    expect([fighter(state, 'P2').health, fighter(state, 'P3').health]).toEqual([100, 100]);
    expect(state.objects).toBeUndefined();
  });

  it('is the only item that passes through', () => {
    expect(ITEM_KINDS.filter(kind => ITEM_RULES[kind].flight.pierce)).toEqual(['crate']);
  });
});

describe('flight and bot aim', () => {
  /** How far the real flight goes before it lands. */
  function range(kind: ObjectKind): number {
    let state = step(duel([held(kind)], 260), [chord()]);
    let last = 0;
    for (let tick = 0; tick < 100; tick++) {
      state = step(state, []);
      const object = state.objects?.[0];
      if (object?.state === 'airborne') last = object.x - 100;
    }
    return last;
  }

  it('lands the chair shortest and the crate farthest, and bots aim inside the flight', () => {
    expect(range('chair')).toBeLessThan(range('bottle'));
    expect(range('bottle')).toBeLessThan(range('crate'));
    for (const kind of ITEM_KINDS) {
      const { throwRange, throwDepth, stance } = ITEM_RULES[kind].aim;
      expect(throwRange, kind).toBeLessThanOrEqual(range(kind) + ITEM_RULES[kind].flight.hitRadius);
      expect(throwRange, kind).toBeGreaterThan(20);
      expect(throwDepth, kind).toBeLessThanOrEqual(ITEM_RULES[kind].flight.hitRadius + 3);
      expect(stance, kind).toBeLessThanOrEqual(throwRange);
    }
  });
});

describe('arena selection', () => {
  it('gives each arena its own things, and every item a home', () => {
    const selection = Object.fromEntries(ARENA_RULE_IDS.map(id => {
      const { items, stageItems } = arenaRules(id === 'station' ? undefined : id as ArenaId);
      return [id, [items, stageItems.map(item => item.kind)]];
    }));
    expect(selection).toEqual({
      station: [['bottle', 'racket', 'umbrella'], ['racket']],
      mesku: [['bottle', 'umbrella', 'racket', 'crate'], ['bottle', 'bottle']],
      kkauppa: [['crate', 'bottle', 'broom'], ['crate']],
      tyovaentalo: [['chair', 'bottle', 'broom'], ['chair']],
      sokeritehdas: [['crate', 'broom', 'bottle'], ['crate']],
      koulu: [['racket', 'chair', 'broom'], ['racket', 'chair']],
    });
    const placed = new Set(ARENA_RULE_IDS.flatMap(id => [
      ...arenaRules(id === 'station' ? undefined : id as ArenaId).items,
    ]));
    expect([...placed].sort()).toEqual([...ITEM_KINDS].sort());
  });

  it('spawns nothing in any arena when items are off', () => {
    for (const id of ARENA_RULE_IDS) {
      const ids = ['P1', 'P2', 'P3', 'P4'];
      let state = createState(ids, 'countdown', {
        items: false, ...(id === 'station' ? {} : { arena: id as ArenaId }),
      });
      for (let tick = 0; tick < 2000; tick++) {
        state = step(state, botInputs(state, ids, 5));
        expect(state.objects, id).toBeUndefined();
      }
    }
  });
});

describe('snapshots', () => {
  it.each([...ITEM_KINDS])('round-trips the %s through use and throw byte for byte', kind => {
    for (const first of [punch(), chord()]) {
      let state = duel([held(kind)], 30);
      for (let tick = 0; tick < 80; tick++) {
        const bytes = encodeStateSnapshot({ version: 1, state });
        const decoded = decodeStateSnapshot(bytes);
        expect(encodeStateSnapshot(decoded)).toEqual(bytes);
        // A restored snapshot plays on exactly like the original.
        expect(step(decoded.state, [])).toEqual(step(state, []));
        state = step(state, tick === 0 ? [first] : []);
      }
    }
  });

  it('rejects impossible item moves and kinds', () => {
    const base = duel([held('chair')]);
    const parse = (changes: Partial<Fighter>) => parseStateSnapshot({ version: 1, state: patch(base, 'P1', changes) });
    for (const move of ['poke', 'sweep', 'heave'] as const) {
      expect(() => parse({ attackMove: move, attackFrames: moveTicks(move), attackCooldown: moveTicks(move) })).not.toThrow();
      expect(() => parse({ attackMove: move, attackFrames: moveTicks(move) + 1 })).toThrow();
    }
    expect(() => parseStateSnapshot({ version: 1, state: { ...base, objects: [{ ...held('chair'), kind: 'sofa' }] } })).toThrow();
  });
});

describe('bots', () => {
  const drive = (state: GameState, ticks: number, seed = 7) => {
    const states = [state];
    for (let tick = 0; tick < ticks; tick++) states.push(step(states.at(-1)!, [botInput(states.at(-1)!, 'P1', seed)]));
    return states;
  };

  it.each([...NEW_KINDS])('fetch the %s, use it on the opponent and repeat it from the same seed', kind => {
    const start = duel([ground(kind, { x: 130 })], 90);
    const states = drive(start, 700);
    expect(states.some(state => state.objects?.[0]?.holder === 'P1')).toBe(true);
    const moves = new Set(states.map(state => fighter(state, 'P1').attackMove));
    expect(moves.has(ITEM_RULES[kind].move), `${kind}: ${[...moves].join()}`).toBe(true);
    expect(states.some(state => fighter(state, 'P2').health < 100)).toBe(true);
    expect(drive(start, 700)).toEqual(states);
  });

  it('use every item move in whole bot matches in the arenas, deterministically', () => {
    const used = new Set<string>();
    const ids = ['P1', 'P2', 'P3', 'P4'];
    for (const arena of ARENA_RULE_IDS) for (const seed of [1, 2, 3]) {
      const setup = arena === 'station' ? {} : { arena: arena as ArenaId };
      let state = createState(ids, 'countdown', setup);
      for (let tick = 0; tick < 3600 && state.phase !== 'results'; tick++) {
        state = step(state, botInputs(state, ids, seed));
        for (const f of state.fighters) if (f.attackMove) used.add(f.attackMove);
      }
    }
    for (const move of ['toss', 'swing', 'poke', 'sweep', 'heave']) expect(used, move).toContain(move);
  });
});

describe('presentation', () => {
  it('poses every item move from the state', () => {
    const start = (kind: ObjectKind) => fighter(step(duel([held(kind)]), [punch()]), 'P1');
    expect(knockdownTag(start('broom'))).toBe('swing');
    expect(knockdownTag(start('chair'))).toBe('throw');
    expect(knockdownTag(start('umbrella'))).toBeUndefined();
    expect(strikePose(start('umbrella').attackMove)).toBe('punch');
    expect(strikePose('kick')).toBe('kick');
    for (const kind of ['broom', 'chair'] as const) {
      let state = step(duel([held(kind)]), [punch()]);
      const progress: number[] = [];
      while (fighter(state, 'P1').attackMove) {
        progress.push(knockdownProgress(fighter(state, 'P1')));
        state = step(state, []);
      }
      expect(progress, kind).toEqual([...progress].sort((a, b) => a - b));
      expect(progress.every(value => value >= 0 && value < 1), kind).toBe(true);
    }
  });

  it('reads the chair throw as a throw and not as an expiry', () => {
    const before = rememberItems(patch(duel([held('chair', { expiresAt: 5 })]), 'P1',
      { attackMove: 'heave', attackFrames: 30 }));
    expect(itemTransitions(before, { ...duel([]), tick: 5 }).map(event => event.type)).toEqual(['throw', 'break']);
  });

  it('gives the new items their own synthesized sounds', () => {
    const hit = (move: 'poke' | 'sweep') => cueForGameEvent({ tick: 1, type: 'HitLanded', move });
    expect([hit('poke'), hit('sweep')]).toEqual(['umbrella-hit', 'broom-hit']);
    for (const cue of ['umbrella-hit', 'broom-hit', 'chair-crash', 'crate-clatter'] as const) {
      expect(CUE_SOUNDS[cue].layers.length, cue).toBeGreaterThan(0);
    }
  });

  it('draws every new item inside its cell, in every state', () => {
    const asset = (path: string) => readFileSync(new URL(`../public/assets/items/${path}`, import.meta.url));
    const sheet = parseSpriteSheet(JSON.parse(asset('items.json').toString('utf8')));
    const image = decodePng(asset('items.png'));
    for (const kind of NEW_KINDS) for (const state of ['held', 'spin', 'ground', 'break']) {
      const frames = sheet.tags.get(`${kind}:${state}`);
      expect(frames?.length, `${kind}:${state}`).toBeGreaterThan(0);
      frames!.forEach((frame, index) => {
        let drawn = 0, edge = 0;
        for (let y = 0; y < frame.h; y++) for (let x = 0; x < frame.w; x++) {
          if (!image.get(frame.x + x, frame.y + y)[3]) continue;
          drawn++;
          if (x === 0 || y === 0 || x === frame.w - 1 || y === frame.h - 1) edge++;
        }
        expect(drawn, `${kind}:${state} ${index}`).toBeGreaterThan(0);
        if (state !== 'break') expect(edge, `${kind}:${state} ${index} clipped`).toBe(0);
      });
    }
  });
});
