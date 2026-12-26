import { describe, expect, it } from 'vitest';
import {
  PRACTICE_HP_FLOOR, PRACTICE_HP_REFILL_TICKS, PRACTICE_ITEM_RESTOCK_TICKS,
  createPracticeSession, setPracticeBehaviour, setPracticeItem, stepPractice, type PracticeSession,
} from '../src/game/simulation/practice';
import { GUARD_COOLDOWN_TICKS, isGuarding } from '../src/game/simulation/closeCombat';
import { ITEM_GROUND_TICKS, ITEM_KINDS, ITEM_LIFETIME_TICKS, itemDeadline } from '../src/game/simulation/items';
import { MATCH_TICKS, OBJECT_SPAWN_TABLE } from '../src/game/simulation/step';
import { botInput } from '../src/game/input/botPolicy';
import { DAZE_IMMUNITY_TICKS, WHISTLE_DAZE_TICKS, isDazed } from '../src/game/simulation/specials';
import type { Fighter, PlayerInput } from '../src/game/simulation/types';

const neutral = (playerId: string): PlayerInput => ({ playerId, moveX: 0, moveY: 0, jump: false });
const press = (buttons: Partial<PlayerInput>): PlayerInput => ({ ...neutral('P1'), ...buttons });
const fighter = (session: PracticeSession, id: string): Fighter => session.state.fighters.find(f => f.id === id)!;
const patch = (session: PracticeSession, id: string, changes: Partial<Fighter>): PracticeSession => ({
  ...session,
  state: { ...session.state, fighters: session.state.fighters.map(f => f.id === id ? { ...f, ...changes } : f) },
});
function run(session: PracticeSession, ticks: number, inputs: PlayerInput[] = []): PracticeSession {
  let next = session;
  for (let tick = 0; tick < ticks; tick++) next = stepPractice(next, inputs);
  return next;
}
/** One press and release, then enough ticks for the move to finish. */
const tap = (session: PracticeSession, buttons: Partial<PlayerInput>, after = 40): PracticeSession =>
  run(run(session, 1, [press(buttons)]), after, [press({})]);
/** P2 right in front of P1. */
const close = (session = run(createPracticeSession(), 1, [press({})])): PracticeSession =>
  patch(patch(session, 'P1', { x: 150, y: 165, facing: 1 }), 'P2', { x: 170, y: 165, facing: -1 });

describe('practice session', () => {
  it('starts fighting at once with the player and one opponent, without stage items', () => {
    const session = createPracticeSession();
    expect(session.state.phase).toBe('fighting');
    expect(session.state.fighters.map(f => f.id)).toEqual(['P1', 'P2']);
    expect(session.state.objects).toBeUndefined();
    expect(session.behaviour).toBe('stand');
    expect(session.item).toBeNull();
  });

  it('has no time limit and spawns no items on its own', () => {
    const session = run(createPracticeSession(), MATCH_TICKS + OBJECT_SPAWN_TABLE.intervalTicks);
    expect(session.state.phase).toBe('fighting');
    expect(session.state.remainingTicks).toBe(createPracticeSession().state.remainingTicks);
    expect(session.state.objects).toBeUndefined();
  });

  it('ignores a button still held from the menu', () => {
    const session = run(createPracticeSession(), 1, [press({ jump: true, punch: true })]);
    expect(fighter(session, 'P1')).toEqual(expect.objectContaining({ z: 0, attackMove: null }));
  });

  it('keeps no score', () => {
    const session = tap(close(), { punch: true });
    expect(fighter(session, 'P2').health).toBeLessThan(100);
    for (const f of session.state.fighters) expect([f.score, f.koCount, f.hitsReceived]).toEqual([0, 0, 0]);
  });

  it('restores health a moment after the last hit', () => {
    let session = tap(close(), { punch: true }, 12);
    const hurt = fighter(session, 'P2').health;
    expect(hurt).toBeLessThan(100);
    session = run(session, PRACTICE_HP_REFILL_TICKS);
    expect(fighter(session, 'P2').health).toBe(100);
  });

  it('never lets a fighter be knocked out', () => {
    let session = close();
    let lowest = 100;
    for (let hit = 0; hit < 20; hit++) {
      session = tap(close(session), { kick: true }, 30);
      lowest = Math.min(lowest, fighter(session, 'P2').health);
      for (const f of session.state.fighters) {
        expect(f.koTimer).toBe(0);
        expect(f.health).toBeGreaterThanOrEqual(PRACTICE_HP_FLOOR);
      }
    }
    expect(lowest).toBeLessThan(100);
  });

  it('drops the guard cooldown as soon as the guard ends', () => {
    const session = stepPractice(patch(createPracticeSession(), 'P1', { guardFrames: GUARD_COOLDOWN_TICKS + 1 }), []);
    expect(fighter(session, 'P1').guardFrames).toBeUndefined();
  });
});

describe('practice opponent', () => {
  it('stands still and faces the player, whatever it is told', () => {
    const start = createPracticeSession();
    const session = run(start, 60, [neutral('P1'), { ...neutral('P2'), moveX: -1, punch: true }]);
    expect(fighter(session, 'P2').x).toBe(fighter(start, 'P2').x);
    expect(fighter(session, 'P2').attackMove).toBeNull();
    const behind = stepPractice(patch(session, 'P1', { x: fighter(session, 'P2').x + 60 }), []);
    expect(fighter(behind, 'P2').facing).toBe(1);
  });

  it('blocks strikes for as long as it is asked to', () => {
    let session = setPracticeBehaviour(close(), 'block');
    session = run(session, 200);
    for (const buttons of [{ punch: true }, { kick: true }]) {
      session = tap(close(session), buttons, 30);
      expect(isGuarding(fighter(session, 'P2'))).toBe(true);
      expect(fighter(session, 'P2').health).toBe(100);
    }
  });

  it('can still be thrown while blocking', () => {
    let session = run(setPracticeBehaviour(close(), 'block'), 1);
    session = run(session, 12, [press({ punch: true, kick: true })]);
    expect(fighter(session, 'P2').health).toBeLessThan(100);
  });

  it('stops blocking when it is told to stand', () => {
    let session = run(setPracticeBehaviour(close(), 'block'), 10);
    session = tap(close(setPracticeBehaviour(session, 'stand')), { punch: true }, 10);
    expect(fighter(session, 'P2').health).toBeLessThan(100);
  });

  it('follows the bot inputs when it is a bot', () => {
    let session = setPracticeBehaviour(createPracticeSession(), 'bot');
    const startX = fighter(session, 'P2').x;
    for (let tick = 0; tick < 120; tick++) {
      session = stepPractice(session, [neutral('P1'), botInput(session.state, 'P2', 7)]);
    }
    expect(fighter(session, 'P2').x).toBeLessThan(startX);
  });
});

describe('practice special moves', () => {
  const special = (): PracticeSession =>
    run(createPracticeSession({ specials: { P1: 'spin', P2: 'whistle' } }), 1, [press({})]);
  const chord = { kick: true, jump: true };

  it('lets the player use the special move again as soon as it ends', () => {
    let session = tap(special(), chord, 60);
    expect(fighter(session, 'P1').specialCooldown).toBeUndefined();
    session = stepPractice(session, [press(chord)]);
    expect(fighter(session, 'P1').attackMove).toBe('spin');
  });

  it('leaves the bot opponent its recharge', () => {
    let session = setPracticeBehaviour(special(), 'bot');
    session = stepPractice(session, [neutral('P1'), { ...neutral('P2'), ...chord }]);
    session = run(session, 120);
    expect(fighter(session, 'P2').specialCooldown).toBeGreaterThan(0);
  });

  it('can whistle the standing opponent again right after the daze', () => {
    const start = close(createPracticeSession({ specials: { P1: 'whistle' } }));
    let session = tap(run(start, 1, [press({})]), chord, 30);
    expect(isDazed(fighter(session, 'P2'))).toBe(true);
    session = run(session, WHISTLE_DAZE_TICKS + 30, [press({})]);
    expect(fighter(session, 'P2').dazeFrames).toBeUndefined();
  });

  it('keeps a whistled blocking opponent from guarding through the daze', () => {
    let session = setPracticeBehaviour(close(), 'block');
    session = stepPractice(patch(session, 'P2', { dazeFrames: DAZE_IMMUNITY_TICKS + 20 }), []);
    expect(isGuarding(fighter(session, 'P2'))).toBe(false);
    session = run(session, 30);
    expect(isGuarding(fighter(session, 'P2'))).toBe(true);
  });
});

describe('practice items', () => {
  it.each(ITEM_KINDS)('puts a %s into the hand of the player', kind => {
    const session = run(setPracticeItem(createPracticeSession(), kind), 2);
    expect(session.state.objects).toEqual([expect.objectContaining({ kind, state: 'held', holder: 'P1' })]);
  });

  it('swaps one item for another and can take it away', () => {
    let session = run(setPracticeItem(createPracticeSession(), 'bottle'), 2);
    session = run(setPracticeItem(session, 'chair'), 2);
    expect(session.state.objects?.map(o => o.kind)).toEqual(['chair']);
    session = run(setPracticeItem(session, null), PRACTICE_ITEM_RESTOCK_TICKS * 2);
    expect(session.state.objects).toBeUndefined();
  });

  it('never times an item out', () => {
    let session = run(setPracticeItem(createPracticeSession(), 'racket'), ITEM_LIFETIME_TICKS + 60);
    expect(session.state.objects?.[0]).toEqual(expect.objectContaining({ kind: 'racket', state: 'held' }));
    expect(itemDeadline(session.state.objects![0]!)! - session.state.tick).toBeGreaterThan(ITEM_LIFETIME_TICKS - 2);
    session = patch(session, 'P1', { downTicks: 30 });
    session = run(session, 1);
    expect(session.state.objects?.[0]?.state).toBe('ground');
    session = run(patch(session, 'P1', { x: 40, downTicks: undefined }), ITEM_GROUND_TICKS + 60);
    expect(session.state.objects?.map(o => o.kind)).toEqual(['racket']);
  });

  it('gives a new one after the item is thrown away', () => {
    let session = run(setPracticeItem(createPracticeSession(), 'bottle'), 2);
    session = tap(session, { punch: true }, 20);
    session = run(session, PRACTICE_ITEM_RESTOCK_TICKS + 60);
    expect(session.state.objects).toEqual([expect.objectContaining({ kind: 'bottle', state: 'held', holder: 'P1' })]);
  });
});

describe('practice determinism', () => {
  it('gives the same session for the same inputs and leaves the old one alone', () => {
    const script = (tick: number): PlayerInput[] => [press({ moveX: tick % 90 < 45 ? 1 : -1, punch: tick % 30 === 0 })];
    const play = () => {
      let session = setPracticeItem(createPracticeSession(), 'broom');
      for (let tick = 0; tick < 300; tick++) session = stepPractice(session, script(tick));
      return session;
    };
    expect(play()).toEqual(play());
    const before = createPracticeSession();
    const copy = JSON.stringify(before);
    stepPractice(before, [press({ moveX: 1 })]);
    expect(JSON.stringify(before)).toBe(copy);
  });
});
