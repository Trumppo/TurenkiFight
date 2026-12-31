import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AUTOPILOT_INTENTS, INTENT_PERSONALITY, autopilotInput, autopilotSeed, buttonsOf, type AutopilotIntent,
} from '../src/game/agent/autopilot';
import { botInput, botPersonality } from '../src/game/input/botPolicy';
import { COUNTDOWN_TICKS, MATCH_TICKS, step } from '../src/game/simulation/step';
import type { Fighter, GameState, PlayerInput } from '../src/game/simulation/types';
import { botMatchState } from './botMetrics';

/** AGENT-AUTOPILOT slice 1: pure autopilot over the built-in bot policy. */

const SEEDS = [1, 0x5eed, 99];
const ids = (count: number): string[] => Array.from({ length: count }, (_, index) => `P${index + 1}`);
const fighter = (state: GameState, id: string): Fighter => state.fighters.find(f => f.id === id)!;
const patch = (state: GameState, id: string, changes: Partial<Fighter>): GameState => ({
  ...state, fighters: state.fighters.map(f => f.id === id ? { ...f, ...changes } : f),
});
const intents = AUTOPILOT_INTENTS.filter((intent): intent is Exclude<AutopilotIntent, 'balanced'> => intent !== 'balanced');

function eightFighters(seed: number): GameState {
  return botMatchState({ mode: 'score-brawl', players: 8, seed }).state;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('autopilot determinism and purity', () => {
  it('gives the same input for the same state and seed', () => {
    const state = eightFighters(1);
    for (const intent of AUTOPILOT_INTENTS) {
      for (const id of ids(8)) {
        const request = { state, slot: id, intent, seed: 0x5eed, sentButtons: ['jump'] };
        const first = autopilotInput(request);
        const second = autopilotInput(request);
        expect(second, `${intent} ${id}`).toEqual(first);
        expect(first.ok).toBe(true);
      }
    }
  });

  it('does not change the state it is given', () => {
    const state = eightFighters(1);
    const before = structuredClone(state);
    const sentBefore = fighter(state, 'P1').previousButtons;
    for (const intent of AUTOPILOT_INTENTS) {
      autopilotInput({ state, slot: 'P1', intent, seed: 7, sentButtons: ['punch', 'kick', 'jump'] });
    }
    expect(state).toEqual(before);
    expect(fighter(state, 'P1').previousButtons).toBe(sentBefore);
  });

  it('uses neither the wall clock nor randomness', () => {
    const state = eightFighters(1);
    const forbidden = () => { throw new Error('clock or random used'); };
    vi.spyOn(Math, 'random').mockImplementation(forbidden);
    vi.spyOn(Date, 'now').mockImplementation(forbidden);
    vi.spyOn(performance, 'now').mockImplementation(forbidden);
    for (const intent of AUTOPILOT_INTENTS) {
      expect(autopilotInput({ state, slot: 'P3', intent, seed: 5 }).ok).toBe(true);
    }
  });
});

describe('autopilot intents', () => {
  it('gives every intent its personality in every slot', () => {
    for (const seed of SEEDS) {
      const state = eightFighters(seed);
      for (const id of ids(8)) {
        for (const intent of intents) {
          const result = autopilotInput({ state, slot: id, intent, seed });
          expect(result, `${intent} ${id} seed ${seed}`).toMatchObject({ ok: true, personality: INTENT_PERSONALITY[intent] });
          if (result.ok) expect(botPersonality(state, id, result.seed)).toBe(INTENT_PERSONALITY[intent]);
        }
      }
    }
  });

  it('keeps the match personality for balanced, which is also the default', () => {
    for (const seed of SEEDS) {
      const state = eightFighters(seed);
      for (const id of ids(8)) {
        const explicit = autopilotInput({ state, slot: id, intent: 'balanced', seed });
        const implicit = autopilotInput({ state, slot: id, seed });
        expect(explicit).toEqual(implicit);
        expect(explicit).toMatchObject({ ok: true, seed, personality: botPersonality(state, id, seed) });
      }
    }
  });

  it('chooses the same seed on every tick of a match, so the bot does not flip', () => {
    const { state: start } = botMatchState({ mode: 'score-brawl', players: 2, seed: 0x5eed });
    let state = start;
    const chosen = new Set<number>();
    for (let tick = 0; tick < 300; tick++) {
      const result = autopilotInput({ state, slot: 'P1', intent: 'throw', seed: 0x5eed });
      if (result.ok) chosen.add(result.seed);
      state = step(state, [result.ok ? result.input : { playerId: 'P1', moveX: 0, moveY: 0, jump: false }, botInput(state, 'P2', 0x5eed)]);
    }
    expect(chosen.size).toBe(1);
  });

  it('refuses an unknown slot', () => {
    expect(autopilotInput({ state: eightFighters(1), slot: 'P9', intent: 'attack', seed: 1 })).toEqual({ ok: false, reason: 'unknown-slot' });
  });

  it('refuses a fixed personality, a wave enemy, for any intent but balanced', () => {
    const state = patch(eightFighters(1), 'P2', { enemy: 'runner' });
    expect(autopilotInput({ state, slot: 'P2', intent: 'attack', seed: 1 })).toEqual({ ok: false, reason: 'fixed-personality' });
    expect(autopilotInput({ state, slot: 'P2', intent: 'balanced', seed: 1 }).ok).toBe(true);
  });

  it('finds a seed for each intent in each slot', () => {
    const state = eightFighters(1);
    for (const id of ids(8)) {
      for (const intent of intents) expect(autopilotSeed(state, id, intent, 1)).toBeDefined();
    }
  });
});

describe('autopilot held buttons', () => {
  it('feeds the sent buttons to the bot instead of the snapshot', () => {
    const { state: start } = botMatchState({ mode: 'score-brawl', players: 2, seed: 0x5eed });
    const sets = [[], ['punch'], ['kick'], ['jump'], ['punch', 'kick'], ['punch', 'kick', 'jump'], ['jumpkick']];
    let state = start;
    for (let tick = 0; tick < 400; tick++) {
      for (const sent of sets) {
        const result = autopilotInput({ state, slot: 'P1', intent: 'attack', seed: 0x5eed, sentButtons: sent });
        if (!result.ok) throw new Error(result.reason);
        const view: GameState = patch(state, 'P1', { previousButtons: sent });
        expect(result.input).toEqual(botInput(view, 'P1', result.seed));
      }
      state = step(state, [{ playerId: 'P1', moveX: 0, moveY: 0, jump: false }, botInput(state, 'P2', 0x5eed)]);
    }
  });

  it('withholds a fresh punch and kick chord while those buttons are still held', () => {
    // A standing opponent just inside grab reach, in front: the bot may press punch and kick
    // together to grab it, but only when neither button was held on the previous frame.
    const { state: start } = botMatchState({ mode: 'score-brawl', players: 2, seed: 1 });
    const fighting = patch(patch({ ...start, phase: 'fighting' }, 'P1', { x: 100, y: 160, facing: 1 }), 'P2', { x: 116, y: 160, facing: -1 });
    let found: { state: GameState; seed: number } | undefined;
    search: for (let seed = 1; seed <= 300; seed++) {
      for (let tick = 0; tick < 120; tick++) {
        const state = { ...fighting, tick };
        const fresh = botInput(state, 'P1', seed);
        const held = botInput(patch(state, 'P1', { previousButtons: ['punch', 'kick'] }), 'P1', seed);
        if (fresh.punch && fresh.kick && !held.punch) {
          found = { state, seed };
          break search;
        }
      }
    }
    expect(found, 'a fresh chord state exists in the sample').toBeDefined();
    const { state, seed } = found!;
    const held = autopilotInput({ state, slot: 'P1', intent: 'balanced', seed, sentButtons: ['punch', 'kick'] });
    if (!held.ok) throw new Error(held.reason);
    expect(Boolean(held.input.punch && held.input.kick)).toBe(false);
  });
});

describe('autopilot in a headless match', () => {
  it.each(AUTOPILOT_INTENTS)('ends a match and both moves and attacks with intent %s', intent => {
    const seed = 0x5eed;
    const { state: start, ids: matchIds } = botMatchState({ mode: 'score-brawl', players: 2, seed });
    let state = start;
    let sent: string[] = [];
    let moved = 0;
    let attacks = 0;
    let previousAttack: GameState['fighters'][number]['attackMove'] = null;
    const limit = COUNTDOWN_TICKS + MATCH_TICKS + 10;
    for (let tick = 0; tick < limit && state.phase !== 'results'; tick++) {
      const mine = autopilotInput({ state, slot: 'P1', intent, seed, sentButtons: sent });
      if (!mine.ok) throw new Error(mine.reason);
      const inputs: PlayerInput[] = matchIds.map(id => id === 'P1' ? mine.input : botInput(state, id, seed));
      sent = buttonsOf(mine.input);
      const next = step(state, inputs);
      if (state.phase === 'fighting') {
        if (mine.input.moveX || mine.input.moveY) moved++;
        const now = fighter(next, 'P1').attackMove;
        if (now && now !== previousAttack) attacks++;
        previousAttack = now;
      }
      state = next;
    }
    expect(state.phase).toBe('results');
    expect(moved).toBeGreaterThan(0);
    expect(attacks).toBeGreaterThan(0);
  });
});
