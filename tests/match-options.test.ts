import { describe, expect, it } from 'vitest';
import { botInput } from '../src/game/input/botPolicy';
import { BOT_DIFFICULTY_PROFILES, BOT_PERSONALITIES, BOT_PROFILES } from '../src/game/input/botProfiles';
import { botProfile } from '../src/game/input/botSense';
import { decodeInputFrame, encodeInputFrame } from '../src/game/protocol/inputFrame';
import { stateSnapshotFingerprint } from '../src/game/protocol/fingerprint';
import { verifyReplay } from '../src/game/protocol/replay';
import { decodeStateSnapshot, encodeStateSnapshot } from '../src/game/protocol/stateSnapshot';
import { BOT_DIFFICULTY_IDS, matchOptionsSetup, type BotDifficulty } from '../src/game/simulation/matchOptions';
import { COUNTDOWN_TICKS, createState, step } from '../src/game/simulation/step';
import type { GameState } from '../src/game/simulation/types';

/** Stage N3: the options a lobby chooses for a match. */

const IDS = ['P1', 'P2', 'P3', 'P4'];
const bots = (state: GameState, seed: number) => state.fighters.map(f => botInput(state, f.id, seed));
const encode = (state: GameState) => encodeStateSnapshot({ version: 1, state });

/** Plays bots from the countdown for `fighting` ticks, reporting every state. */
function play(state: GameState, fighting: number, seed: number, seen: (state: GameState) => void = () => {}): GameState {
  let current = state;
  for (let tick = 0; tick < COUNTDOWN_TICKS + fighting && current.phase !== 'results'; tick += 1) {
    current = step(current, bots(current, seed));
    seen(current);
  }
  return current;
}

/** The state as one bot of a given level sees it, so two levels can meet. */
const seenAt = (state: GameState, level: BotDifficulty): GameState =>
  ({ ...state, botDifficulty: level === 'normal' ? undefined : level });

describe('default options', () => {
  it('change nothing in the match that was there before', () => {
    const setup = { ids: IDS, phase: 'countdown' as const };
    const plain = createState(setup);
    const chosen = createState({ ...setup, ...matchOptionsSetup({ botDifficulty: 'normal', items: true }) });
    expect(matchOptionsSetup({ botDifficulty: 'normal', items: true })).toEqual({});
    expect(chosen).toEqual(plain);
    expect(createState({ ...setup, botDifficulty: 'normal', items: true })).toEqual(plain);
    expect(encode(chosen)).toBe(encode(plain));
    expect(Object.keys(plain)).not.toContain('botDifficulty');
    expect(Object.keys(plain)).not.toContain('itemsOff');
  });

  it('keeps normal bots as the profiles they already were', () => {
    for (const personality of BOT_PERSONALITIES) {
      expect(BOT_DIFFICULTY_PROFILES.normal[personality]).toBe(BOT_PROFILES[personality]);
    }
    const state = createState({ ids: IDS, phase: 'fighting' });
    expect(Object.values(BOT_PROFILES)).toContain(botProfile(state, 'P1', 7));
  });
});

describe('items off', () => {
  it('puts no item on the stage and never spawns one', () => {
    const on = createState({ ids: IDS, phase: 'countdown', arena: 'kkauppa' });
    expect(on.objects?.length).toBeGreaterThan(0);
    for (const arena of [undefined, 'kkauppa', 'mesku', 'tyovaentalo', 'koulu', 'sokeritehdas'] as const) {
      const off = createState({ ids: IDS, phase: 'countdown', items: false, ...(arena ? { arena } : {}) });
      expect(off.itemsOff).toBe(true);
      expect(off.objects).toBeUndefined();
      let objects = 0;
      const last = play(off, 1300, 11, state => { objects += state.objects?.length ?? 0; });
      expect(objects, arena ?? 'station').toBe(0);
      expect(last.itemsOff).toBe(true);
    }
    // The same stretch with items on does spawn them.
    let spawned = 0;
    play(createState({ ids: IDS, phase: 'countdown' }), 1300, 11, state => { spawned += state.objects?.length ?? 0; });
    expect(spawned).toBeGreaterThan(0);
  });
});

describe('bot difficulty', () => {
  it('is data: easy is slower and milder than normal, hard quicker and keener', () => {
    for (const personality of BOT_PERSONALITIES) {
      const [easy, normal, hard] = BOT_DIFFICULTY_IDS.map(id => BOT_DIFFICULTY_PROFILES[id][personality]);
      expect(easy!.reactionTicks).toBeGreaterThan(normal!.reactionTicks);
      expect(hard!.reactionTicks).toBeLessThan(normal!.reactionTicks);
      expect(easy!.aggression).toBeLessThan(normal!.aggression);
      expect(hard!.aggression).toBeGreaterThan(normal!.aggression);
      expect(easy!.mistakeChance).toBeGreaterThan(normal!.mistakeChance);
      expect(hard!.mistakeChance).toBeLessThan(normal!.mistakeChance);
      for (const profile of [easy!, hard!]) {
        for (const [key, value] of Object.entries(profile)) {
          if (key === 'tactics' || !/Chance$|^aggression$/.test(key)) continue;
          expect(value, key).toBeGreaterThanOrEqual(0);
          expect(value, key).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it('decides which bot wins when two levels meet', () => {
    /** Points of `a` and `b` over duels, each side and seed both ways round. */
    const duel = (a: BotDifficulty, b: BotDifficulty) => {
      const total = { a: 0, b: 0 };
      for (let seed = 1; seed <= 24; seed += 1) {
        for (const swapped of [false, true]) {
          const level = { P1: swapped ? b : a, P2: swapped ? a : b } as Record<string, BotDifficulty>;
          // Without arena events (N4): this compares bot skill, and the dodging they cause shifts the margin.
          let state = createState({ ids: ['P1', 'P2'], phase: 'countdown', durationMinutes: 1, hazards: false });
          while (state.phase !== 'results') {
            const current = state;
            state = step(current, current.fighters.map(f =>
              botInput(seenAt(current, level[f.id]!), f.id, seed * 7919)));
          }
          const score = (id: string) => state.fighters.find(f => f.id === id)!.score;
          total.a += score(swapped ? 'P2' : 'P1');
          total.b += score(swapped ? 'P1' : 'P2');
        }
      }
      return total;
    };
    const easy = duel('normal', 'easy');
    expect(easy.a).toBeGreaterThan(easy.b * 1.25);
    const hard = duel('hard', 'normal');
    expect(hard.a).toBeGreaterThan(hard.b * 1.15);
  }, 60_000);
});

describe('snapshots and replays', () => {
  it('carries both options and continues exactly from a restored snapshot', () => {
    for (const botDifficulty of ['easy', 'hard'] as const) {
      const initial = createState({ ids: IDS, phase: 'countdown', botDifficulty, items: false });
      const half = play(initial, 300, 23);
      const restored = decodeStateSnapshot(encode(half)).state;
      expect(restored).toMatchObject({ botDifficulty, itemsOff: true });
      expect(encode(play(restored, 120, 23))).toBe(encode(play(half, 120, 23)));
    }
  });

  it('verifies a replay recorded with the options', () => {
    const initial = createState({ ids: IDS, phase: 'countdown', botDifficulty: 'hard', items: false });
    let state = initial;
    const frames = [];
    const checkpoints = [];
    for (let tick = 0; tick < 600; tick += 1) {
      const frame = decodeInputFrame(encodeInputFrame({ version: 1, tick: state.tick, inputs: bots(state, 5) }));
      frames.push(frame);
      state = step(state, frame.inputs);
      if (tick % 100 === 99) {
        checkpoints.push({ tick: state.tick, fingerprint: stateSnapshotFingerprint({ version: 1, state }) });
      }
    }
    const result = verifyReplay({ version: 1, initial: { version: 1, state: initial }, frames, checkpoints });
    expect(result.final.state).toMatchObject({ botDifficulty: 'hard', itemsOff: true });
  });

  it('rejects values that are not canonical or cannot happen', () => {
    const base = createState({ ids: IDS, phase: 'countdown', items: false });
    const wire = (extra: object) => () => decodeStateSnapshot(JSON.stringify({ version: 1, state: { ...base, ...extra } }));
    expect(wire({})).not.toThrow();
    for (const extra of [
      { botDifficulty: 'normal' }, { botDifficulty: 'brutal' }, { botDifficulty: null },
      { itemsOff: false }, { itemsOff: 1 },
      { objects: [{ id: 'O1', kind: 'bottle', x: 100, y: 160, z: 0, state: 'ground' }] },
    ]) {
      expect(wire(extra), JSON.stringify(extra)).toThrow();
    }
    expect(() => createState({ ids: IDS, botDifficulty: 'brutal' as BotDifficulty })).toThrow();
  });
});
