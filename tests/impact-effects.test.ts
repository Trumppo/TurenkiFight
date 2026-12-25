import { describe, expect, it } from 'vitest';
import { GRAB_IMMUNITY_TICKS } from '../src/game/simulation/bodyThrow';
import { createState, KNOCKDOWN_TICKS, step } from '../src/game/simulation/step';
import type { Fighter, GameEvent, GameState, Move } from '../src/game/simulation/types';
import { CombatFeedbackState, MAX_LIVE_DUST } from '../src/game/presentation/combatFeedback';
import {
  applyShake, burstStyle, flashFor, FLASH_MIN_INTERVAL_MS, hitStrength, ImpactFlash, MAX_FLASH_ALPHA,
  punchFor, shakeFor, strengthFromDamage, type Impact,
} from '../src/game/presentation/impactEffects';
import {
  EFFECTS_STORAGE_KEY, loadEffectsLevel, nextEffectsLevel, saveEffectsLevel,
} from '../src/game/presentation/effectsSettings';
import { VIEWPORT } from '../src/game/presentation/viewport';

const match = (ids = ['P1', 'P2']): GameState => createState({ ids, phase: 'fighting' });

/** One step's worth of events, as the scenes observe them. */
function frame(state: GameState, tick: number, events: GameEvent[] = []): GameState {
  state.tick = tick;
  state.events = events;
  return state;
}

const hit = (tick: number, move: Move, attacker = 'P1', target = 'P2'): GameEvent =>
  ({ tick, type: 'HitLanded', attacker, target, move });
const knockout = (tick: number, attacker = 'P1', target = 'P2'): GameEvent =>
  ({ tick, type: 'Knockout', attacker, target });

/** Records every drawing call with its arguments. */
function recorder(): { calls: Array<{ name: string; args: number[] }>; graphics: never } {
  const calls: Array<{ name: string; args: number[] }> = [];
  let graphics: unknown;
  graphics = new Proxy({}, {
    get: (_target, key) => (...args: number[]) => {
      calls.push({ name: String(key), args });
      return graphics;
    },
  });
  return { calls, graphics: graphics as never };
}

const rects = (calls: Array<{ name: string; args: number[] }>) => calls.filter(call => call.name === 'fillRect');
/** A full-screen overlay: a rectangle at least as wide as the arena view. */
const overlays = (calls: Array<{ name: string; args: number[] }>) => rects(calls).filter(call => call.args[2]! >= VIEWPORT.logicalWidth);

describe('impact weight', () => {
  it('grows from a jab to a jumpkick', () => {
    expect((['punch', 'poke'] as const).map(hitStrength)).toEqual(['light', 'light']);
    expect((['kick', 'swing'] as const).map(hitStrength)).toEqual(['medium', 'medium']);
    expect((['jumpkick', 'sweep', 'throw'] as const).map(hitStrength)).toEqual(['heavy', 'heavy', 'heavy']);
    expect([8, 15, 24].map(strengthFromDamage)).toEqual(['light', 'medium', 'heavy']);
  });

  it('gives a heavier impact a longer, wider burst and a stronger shake', () => {
    const order: Impact[] = [{ strength: 'light' }, { strength: 'medium' }, { strength: 'heavy' }, { strength: 'ko' }];
    for (let index = 1; index < order.length; index++) {
      const [less, more] = [burstStyle(order[index - 1]!), burstStyle(order[index]!)];
      expect(more.lifeMs).toBeGreaterThan(less.lifeMs);
      expect(more.reach).toBeGreaterThan(less.reach);
      expect(more.shards).toBeGreaterThan(less.shards);
      expect(punchFor(order[index]!).intensity).toBeGreaterThan(punchFor(order[index - 1]!).intensity);
    }
    // The jab and the knockout keep the camera punch they already had.
    expect(punchFor({ strength: 'light' })).toMatchObject({ reason: 'hit', duration: 32, intensity: 0.0015, flash: 0 });
    expect(punchFor({ strength: 'ko' })).toMatchObject({ reason: 'knockout', duration: 140, intensity: 0.007 });
  });

  it('flashes only for heavy hits and knockouts, and never brightly', () => {
    expect(punchFor({ strength: 'light' }).flash).toBe(0);
    expect(punchFor({ strength: 'medium' }).flash).toBe(0);
    for (const impact of [{ strength: 'heavy' }, { strength: 'ko' }, { strength: 'ko', boss: 'takes' }] as const) {
      expect(punchFor(impact).flash).toBeGreaterThan(0);
      expect(punchFor(impact).flash).toBeLessThanOrEqual(MAX_FLASH_ALPHA);
    }
  });

  it('gives the boss its own colours and a bigger knockout', () => {
    const plain = burstStyle({ strength: 'medium' });
    expect(burstStyle({ strength: 'medium', boss: 'deals' }).color).not.toBe(plain.color);
    expect(burstStyle({ strength: 'medium', boss: 'takes' }).color).not.toBe(plain.color);
    expect(burstStyle({ strength: 'medium', boss: 'takes' }).color)
      .not.toBe(burstStyle({ strength: 'medium', boss: 'deals' }).color);
    expect(punchFor({ strength: 'medium', boss: 'deals' }).intensity)
      .toBeGreaterThan(punchFor({ strength: 'medium' }).intensity);
    expect(punchFor({ strength: 'ko', boss: 'takes' }).intensity).toBeGreaterThan(punchFor({ strength: 'ko' }).intensity);
    expect(burstStyle({ strength: 'ko', boss: 'takes' }).reach).toBeGreaterThan(burstStyle({ strength: 'ko' }).reach);
  });
});

describe('effects level and reduced motion', () => {
  const heavy = punchFor({ strength: 'heavy' });

  it('shakes less on low, not at all when off or under reduced motion', () => {
    expect(shakeFor(heavy, 'full', false)).toEqual({ duration: heavy.duration, intensity: heavy.intensity });
    expect(shakeFor(heavy, 'light', false)!.intensity).toBeLessThan(heavy.intensity);
    expect(shakeFor(heavy, 'off', false)).toBeNull();
    expect(shakeFor(heavy, 'full', true)).toBeNull();
  });

  it('flashes on full only', () => {
    expect(flashFor(heavy.flash, 'full', false)).toBe(heavy.flash);
    expect(flashFor(heavy.flash, 'light', false)).toBe(0);
    expect(flashFor(heavy.flash, 'off', false)).toBe(0);
    expect(flashFor(heavy.flash, 'full', true)).toBe(0);
  });

  it('stores the choice and survives missing or broken storage', () => {
    const data = new Map<string, string>();
    const storage = {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => { data.set(key, value); },
    };
    expect(loadEffectsLevel(storage)).toBe('full');
    saveEffectsLevel('off', storage);
    expect(data.get(EFFECTS_STORAGE_KEY)).toBe('off');
    expect(loadEffectsLevel(storage)).toBe('off');
    data.set(EFFECTS_STORAGE_KEY, 'loud');
    expect(loadEffectsLevel(storage)).toBe('full');
    const broken = {
      getItem: () => { throw new Error('blocked'); },
      setItem: () => { throw new Error('blocked'); },
    };
    expect(loadEffectsLevel(broken)).toBe('full');
    expect(() => saveEffectsLevel('light', broken)).not.toThrow();
    expect([nextEffectsLevel('full'), nextEffectsLevel('light'), nextEffectsLevel('off')]).toEqual(['light', 'off', 'full']);
  });
});

describe('flash', () => {
  it('fades once, never pulses, and cannot repeat faster than twice a second', () => {
    expect(FLASH_MIN_INTERVAL_MS).toBeGreaterThanOrEqual(500);
    const flash = new ImpactFlash();
    expect(flash.trigger(0.2)).toBe(true);
    let last = flash.alpha();
    expect(last).toBeCloseTo(0.2);
    for (let elapsed = 20; elapsed <= 200; elapsed += 20) {
      flash.advance(20);
      expect(flash.alpha()).toBeLessThanOrEqual(last);
      last = flash.alpha();
    }
    expect(last).toBe(0);
    expect(flash.trigger(0.2)).toBe(false);
    expect(flash.alpha()).toBe(0);
    flash.advance(FLASH_MIN_INTERVAL_MS - 200);
    expect(flash.trigger(1)).toBe(true);
    expect(flash.alpha()).toBe(MAX_FLASH_ALPHA);
  });

  it('stays dark for no alpha', () => {
    const flash = new ImpactFlash();
    expect(flash.trigger(0)).toBe(false);
    expect(flash.alpha()).toBe(0);
  });
});

describe('camera shake', () => {
  function camera() {
    const shakes: number[] = [];
    const effect = { isRunning: false, intensity: { x: 0 } };
    return {
      shakes,
      effect,
      target: {
        shakeEffect: effect,
        shake: (_duration: number, intensity: number) => {
          shakes.push(intensity);
          effect.isRunning = true;
          effect.intensity.x = intensity;
        },
      },
    };
  }

  it('lets a stronger shake take over but never a weaker one', () => {
    const { target, shakes, effect } = camera();
    expect(applyShake(target, { duration: 100, intensity: 0.005 })).toBe(true);
    expect(applyShake(target, { duration: 32, intensity: 0.0015 })).toBe(false);
    expect(applyShake(target, { duration: 140, intensity: 0.007 })).toBe(true);
    effect.isRunning = false;
    expect(applyShake(target, { duration: 32, intensity: 0.0015 })).toBe(true);
    expect(shakes).toEqual([0.005, 0.007, 0.0015]);
  });
});

describe('impact feedback from the observed match', () => {
  it('weights the burst and the punch by the move and hands the punch out once', () => {
    const state = match();
    const feedback = new CombatFeedbackState();
    feedback.observe(frame(state, 1, [hit(1, 'punch')]));
    expect(feedback.takePunch()).toMatchObject({ reason: 'hit', intensity: punchFor({ strength: 'light' }).intensity });
    expect(feedback.takePunch()).toBeNull();
    feedback.observe(frame(state, 2, [hit(2, 'punch'), hit(2, 'jumpkick', 'P2', 'P1')]));
    expect(feedback.diagnostics().impacts).toEqual(['light', 'light', 'heavy']);
    expect(feedback.takePunch()!.intensity).toBe(punchFor({ strength: 'heavy' }).intensity);
  });

  it('turns the hit that knocks out into a knockout burst with dust', () => {
    const state = match();
    const feedback = new CombatFeedbackState();
    feedback.observe(frame(state, 1, [hit(1, 'punch'), knockout(1)]));
    expect(feedback.diagnostics()).toMatchObject({ impacts: ['ko'], knockoutTargets: ['P2'], liveDust: 1 });
    expect(feedback.takePunch()).toMatchObject({ reason: 'knockout', duration: 140, intensity: 0.007 });
    expect(feedback.diagnostics().flashAlpha).toBeGreaterThan(0);
  });

  it('marks the boss dealing and taking hits', () => {
    const state = match();
    state.fighters[1]!.enemy = 'boss';
    const feedback = new CombatFeedbackState();
    feedback.observe(frame(state, 1, [hit(1, 'kick', 'P2', 'P1')]));
    feedback.observe(frame(state, 2, [hit(2, 'kick', 'P1', 'P2')]));
    feedback.observe(frame(state, 3, [hit(3, 'kick', 'P1', 'P2'), knockout(3)]));
    expect(feedback.diagnostics().impacts).toEqual(['medium:boss-deals', 'medium:boss-takes', 'ko:boss-takes']);
    expect(feedback.takePunch()!.intensity).toBe(punchFor({ strength: 'ko', boss: 'takes' }).intensity);
  });

  it('puts the burst of a thrown item on its target, not halfway to the thrower', () => {
    const state = match();
    Object.assign(state.fighters[0]!, { x: 40, y: 160 });
    Object.assign(state.fighters[1]!, { x: 320, y: 160 });
    const feedback = new CombatFeedbackState();
    feedback.observe(frame(state, 1, [hit(1, 'throw')]));
    const { calls, graphics } = recorder();
    feedback.draw(graphics, false);
    const near = rects(calls).filter(call => call.args[2]! < VIEWPORT.logicalWidth);
    expect(near.length).toBeGreaterThan(0);
    for (const call of near) expect(Math.abs(call.args[0]! - 320)).toBeLessThan(60);
  });

  it('raises dust once when a knocked down fighter reaches the floor', () => {
    const state = match();
    const target = state.fighters[1]!;
    const feedback = new CombatFeedbackState();
    feedback.observe(frame(state, 1));
    Object.assign(target, { downTicks: KNOCKDOWN_TICKS, z: 20 });
    feedback.observe(frame(state, 2));
    expect(feedback.diagnostics().liveDust).toBe(0);
    target.z = 0;
    target.downTicks = KNOCKDOWN_TICKS - 20;
    feedback.observe(frame(state, 3));
    feedback.observe(frame(state, 4));
    expect(feedback.diagnostics().liveDust).toBe(1);
    expect(feedback.takePunch()).toBeNull();
  });

  it('waits for the fall before the dust of a fighter floored while standing', () => {
    const state = match();
    const target = state.fighters[1]!;
    const feedback = new CombatFeedbackState();
    feedback.observe(frame(state, 1));
    target.downTicks = KNOCKDOWN_TICKS;
    feedback.observe(frame(state, 2));
    expect(feedback.diagnostics().liveDust).toBe(0);
    target.downTicks = KNOCKDOWN_TICKS - 9;
    feedback.observe(frame(state, 3));
    expect(feedback.diagnostics().liveDust).toBe(1);
  });

  it('kicks up dust at the release of a throw and slams on landing', () => {
    const state = match();
    const body = state.fighters[1]!;
    const feedback = new CombatFeedbackState();
    feedback.observe(frame(state, 1));
    Object.assign(body, { thrownBy: 'P1', z: 24, downTicks: KNOCKDOWN_TICKS });
    feedback.observe(frame(state, 2));
    expect(feedback.diagnostics().liveDust).toBe(1);
    delete body.thrownBy;
    Object.assign(body, { z: 0, grabImmunity: GRAB_IMMUNITY_TICKS });
    feedback.observe(frame(state, 3));
    expect(feedback.diagnostics().liveDust).toBe(2);
    expect(feedback.takePunch()).toMatchObject({ reason: 'slam' });
  });

  it('announces the boss walking back into the fight', () => {
    const state = match();
    const boss = state.fighters[1]!;
    Object.assign(boss, { enemy: 'boss', eliminated: true } satisfies Partial<Fighter>);
    const feedback = new CombatFeedbackState();
    feedback.observe(frame(state, 1));
    boss.eliminated = false;
    feedback.observe(frame(state, 2));
    expect(feedback.diagnostics().liveDust).toBe(1);
    expect(feedback.takePunch()).toMatchObject({ reason: 'entrance' });
  });

  it('stays quiet about fighters it sees for the first time', () => {
    const state = match();
    Object.assign(state.fighters[1]!, { downTicks: 30, thrownBy: 'P1' });
    const feedback = new CombatFeedbackState();
    feedback.observe(frame(state, 100));
    expect(feedback.diagnostics().liveDust).toBe(0);
    expect(feedback.takePunch()).toBeNull();
  });

  it.each([
    ['a standing throw', { punch: true, kick: true }, ['hit', 'slam']],
    ['a jumpkick', { jump: true }, ['hit']],
  ] as const)('follows %s of the real simulation', (_name, keys, reasons) => {
    let state = match();
    Object.assign(state.fighters[0]!, { x: 170, y: 160, facing: 1 });
    Object.assign(state.fighters[1]!, { x: 184, y: 160 });
    const feedback = new CombatFeedbackState();
    feedback.observe(state);
    const punches: string[] = [];
    let dustPuffs = 0;
    for (let tick = 0; tick < 150; tick++) {
      // A jumpkick needs the jump first.
      const pressed = tick === 0 ? keys : tick === 18 && 'jump' in keys ? { jumpkick: true } : {};
      state = step(state, [{ playerId: 'P1', moveX: 0, moveY: 0, jump: false, ...pressed }]);
      const before = feedback.diagnostics().liveDust;
      feedback.observe(state);
      dustPuffs += feedback.diagnostics().liveDust - before;
      const punch = feedback.takePunch();
      if (punch) punches.push(punch.reason);
    }
    expect(punches).toEqual(reasons);
    // The standing throw: dust at the release and at the landing. The jumpkick: the fall.
    expect(dustPuffs).toBe(reasons.length);
  });

  it('forgets everything on reset and when the match clock starts over', () => {
    const state = match();
    const feedback = new CombatFeedbackState();
    feedback.observe(frame(state, 50, [hit(50, 'jumpkick'), knockout(50)]));
    feedback.reset();
    expect(feedback.diagnostics()).toMatchObject({ liveSparks: 0, liveDust: 0, flashAlpha: 0, knockoutTargets: [] });
    expect(feedback.takePunch()).toBeNull();
    feedback.observe(frame(state, 50));
    state.fighters[1]!.thrownBy = 'P1';
    feedback.observe(frame(state, 2));
    expect(feedback.diagnostics().liveDust).toBe(0);
  });

  it('keeps the dust bounded and lets every effect expire', () => {
    const state = match();
    const feedback = new CombatFeedbackState();
    for (let tick = 1; tick <= MAX_LIVE_DUST * 3; tick++) feedback.observe(frame(state, tick, [knockout(tick)]));
    expect(feedback.diagnostics().liveDust).toBe(MAX_LIVE_DUST);
    feedback.advance(1000);
    expect(feedback.diagnostics()).toMatchObject({ liveSparks: 0, liveDust: 0, flashAlpha: 0, knockoutTargets: [] });
  });

  it('only reads the match', () => {
    const state = match();
    Object.assign(state.fighters[1]!, { downTicks: 40, enemy: 'boss' });
    const feedback = new CombatFeedbackState();
    feedback.observe(frame(state, 1, [hit(1, 'jumpkick'), knockout(1)]));
    const before = JSON.stringify(state);
    const freeze = (value: unknown): void => {
      if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
    };
    freeze(state);
    expect(() => {
      feedback.observe(state);
      feedback.advance(16);
      feedback.draw(recorder().graphics, false);
      feedback.takePunch();
    }).not.toThrow();
    expect(JSON.stringify(state)).toBe(before);
  });
});

describe('impact drawing', () => {
  function heavyKnockdown(): CombatFeedbackState {
    const state = match();
    const feedback = new CombatFeedbackState();
    feedback.observe(frame(state, 1));
    feedback.observe(frame(state, 2, [hit(2, 'jumpkick'), knockout(2)]));
    feedback.advance(30);
    return feedback;
  }

  const draw = (reducedMotion: boolean, level: 'full' | 'light' | 'off') => {
    const { calls, graphics } = recorder();
    heavyKnockdown().draw(graphics, reducedMotion, level);
    return calls;
  };

  it('draws whole-pixel blocks and one flash on full', () => {
    const calls = draw(false, 'full');
    for (const call of rects(calls)) expect(call.args.every(Number.isInteger)).toBe(true);
    expect(overlays(calls)).toHaveLength(1);
  });

  it('draws fewer blocks and no flash on low', () => {
    const calls = draw(false, 'light');
    expect(overlays(calls)).toHaveLength(0);
    expect(rects(calls).length).toBeGreaterThan(2);
    expect(rects(calls).length).toBeLessThan(rects(draw(false, 'full')).length / 2 + 4);
  });

  it('keeps only the static hit and knockout markers when off or under reduced motion', () => {
    for (const calls of [draw(false, 'off'), draw(true, 'full')]) {
      expect(overlays(calls)).toHaveLength(0);
      expect(rects(calls).map(call => call.args.slice(2))).toEqual([[4, 4]]);
      expect(calls.filter(call => call.name === 'strokeCircle').map(call => call.args[2])).toEqual([9]);
    }
  });
});
