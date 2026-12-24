import { beforeAll, describe, expect, it } from 'vitest';
import {
  BOT_PERSONALITIES, BOT_PROFILES, botInput, botInputs, botItemIntent, botPersonality, type BotPersonality,
} from '../src/game/input/botPolicy';
import { decodeStateSnapshot, encodeStateSnapshot } from '../src/game/protocol/stateSnapshot';
import { arenaRules, hazardActiveStart, hazardWarningStart, isInsideHazardBand } from '../src/game/simulation/arenas';
import { createState, step } from '../src/game/simulation/step';
import { zoneRangeForStage, ZONE_STAGES } from '../src/game/simulation/zone';
import type { Fighter, GameState, SimObject } from '../src/game/simulation/types';
import { botMatchState, comparisonSetups, measureBots, type BotMetrics } from './botMetrics';

/**
 * Lively bots (owner feedback 2026-12-24): more movement, the whole move set,
 * items, hops and personalities, without becoming harder to beat.
 *
 * BEFORE holds the previous policy measured by `botMetrics.ts` on the same
 * sixteen matches (all four modes on all four arenas, four or eight bots) at
 * main 96a2a08, with stage items. The bounds below are deliberately looser than what the new
 * policy measures, so tuning a profile does not mean re-pinning this file.
 */
const BEFORE = {
  ticks: 68217, jumps: 541, punches: 1345, kicks: 1702, jumpkicks: 395, itemPickups: 373, hits: 4434,
  movingPct: 35.8, depthPct: 15, retreatPct: 4.4, crowdedPct: 21.4, longestIdle: 175, environmentDamage: 514,
  lastManStandingTicks: 2897, waveTicks: 7720,
} as const;

const SEED = 0x5eed;
const ids = (count: number): string[] => Array.from({ length: count }, (_, index) => `P${index + 1}`);

const patch = (state: GameState, id: string, changes: Partial<Fighter>): GameState => ({
  ...state, fighters: state.fighters.map(fighter => fighter.id === id ? { ...fighter, ...changes } : fighter),
});
const fighter = (state: GameState, id: string): Fighter => state.fighters.find(f => f.id === id)!;
const bottle = (x: number, y: number): SimObject => ({ id: 'O1', kind: 'bottle', x, y, z: 0, state: 'ground' });

/** A seed that deals the wanted personality to the player. */
function seedFor(state: GameState, id: string, personality: BotPersonality): number {
  for (let seed = 1; seed < 1000; seed++) if (botPersonality(state, id, seed) === personality) return seed;
  throw new Error(`No seed makes ${id} a ${personality}`);
}

describe('bot personalities', () => {
  it('deals all five to any five slots, the same on every call, anew with another seed', () => {
    const state = createState(ids(8), 'fighting');
    for (const seed of [1, 2, SEED]) {
      const dealt = ids(8).map(id => botPersonality(state, id, seed));
      for (let from = 0; from <= 3; from++) expect(new Set(dealt.slice(from, from + 5)).size).toBe(5);
      expect(ids(8).map(id => botPersonality(state, id, seed))).toEqual(dealt);
    }
    expect(new Set(ids(30).map((_, seed) => botPersonality(state, 'P1', seed)))).toEqual(new Set(BOT_PERSONALITIES));
  });

  it('keeps every profile within sane bounds', () => {
    for (const [name, profile] of Object.entries(BOT_PROFILES)) {
      const weights = Object.values(profile.tactics).reduce((sum, weight) => sum + weight, 0);
      expect(weights, name).toBeCloseTo(1, 5);
      // Never a perfect opponent: it hesitates, misjudges and reacts late.
      expect(profile.aggression, name).toBeLessThan(0.9);
      expect(profile.mistakeChance, name).toBeGreaterThan(0);
      expect(profile.reactionTicks, name).toBeGreaterThanOrEqual(3);
      expect(profile.dodgeChance, name).toBeLessThan(0.75);
      expect(profile.guardChance, name).toBeLessThan(0.5);
    }
  });
});

describe('lively bot matches, before and after', () => {
  let now: BotMetrics;
  let lms: BotMetrics;
  let wave: BotMetrics;
  beforeAll(() => {
    const setups = comparisonSetups();
    now = measureBots(setups, botPersonality);
    lms = measureBots(setups.filter(setup => setup.mode === 'last-man-standing'));
    wave = measureBots(setups.filter(setup => setup.mode === 'wave'));
    console.log('bot metrics', JSON.stringify(now));
  }, 120_000);

  it('hops and attacks from the air clearly more', () => {
    expect(now.jumps).toBeGreaterThan(BEFORE.jumps * 1.35);
    expect(now.jumpkicks).toBeGreaterThan(BEFORE.jumpkicks * 1.25);
  });

  it('moves in both directions, backs off and does not freeze or shake', () => {
    expect(now.movingPct).toBeGreaterThan(55);
    expect(now.depthPct).toBeGreaterThan(30);
    expect(now.retreatPct).toBeGreaterThan(12);
    expect(now.longestIdle).toBeLessThanOrEqual(90);
    // Under two visible shakes per match; 254 before the turning rules were fixed.
    expect(now.shakes).toBeLessThanOrEqual(30);
    expect(now.crowdedPct).toBeLessThan(BEFORE.crowdedPct);
  });

  it('uses the whole move set and the items', () => {
    for (const key of ['punches', 'kicks', 'jumpkicks', 'guards', 'standingThrows', 'bodyThrows', 'swings', 'itemThrows'] as const) {
      expect(now[key], key).toBeGreaterThan(50);
    }
    expect(now.itemPickups).toBeGreaterThan(BEFORE.itemPickups);
  });

  it('keeps off the collapsing shelf and inside the zone', () => {
    expect(now.environmentDamage).toBeLessThan(BEFORE.environmentDamage / 2);
  });

  it('is not harder to beat: it lands no more hits than before', () => {
    expect(now.hits).toBeLessThan(BEFORE.hits);
    expect(now.punches + now.kicks).toBeLessThan(BEFORE.punches + BEFORE.kicks);
  });

  it('finishes every match without dragging it out', () => {
    expect(now.finished).toBe(now.matches);
    expect(lms.ticks).toBeLessThan(BEFORE.lastManStandingTicks * 1.6);
    expect(wave.ticks).toBeLessThan(BEFORE.waveTicks * 1.6);
  });

  it('has characters that play differently', () => {
    type Key = 'jumps' | 'strikes' | 'throws' | 'guards';
    const rate = (name: BotPersonality, key: Key): number => now.byPersonality[name]![key] / now.byPersonality[name]!.freeTicks;
    const most = (key: Key): string => [...BOT_PERSONALITIES].sort((a, b) => rate(b, key) - rate(a, key))[0]!;
    expect(most('jumps')).toBe('jumper');
    expect(most('throws')).toBe('thrower');
    expect(most('strikes')).toBe('brawler');
    expect(most('guards')).toBe('dodger');
  });
});

describe('bot items', () => {
  it('lets the collector cross the arena for an item and others leave it', () => {
    const base = createState({ ids: ids(2), phase: 'fighting' });
    const placed = patch(patch({ ...base, objects: [bottle(330, 190)] }, 'P1', { x: 60, y: 140, facing: -1 }),
      'P2', { x: 16, y: 190, facing: 1 });
    const collector = seedFor(placed, 'P1', 'collector');
    expect(botItemIntent(placed, 'P1', collector)).toEqual({ action: 'fetch', objectId: 'O1' });
    let state = placed;
    for (let tick = 0; tick < 400 && state.objects?.[0]?.holder !== 'P1'; tick++) {
      state = step(state, [botInput(state, 'P1', collector)]);
    }
    expect(state.objects?.[0]?.holder).toBe('P1');
    expect(botItemIntent(placed, 'P1', seedFor(placed, 'P1', 'brawler'))).toBeNull();
  });

  it('leaves a far item to the fighter standing next to it', () => {
    const base = createState({ ids: ids(2), phase: 'fighting' });
    const placed = patch(patch({ ...base, objects: [bottle(300, 160)] }, 'P1', { x: 80, y: 160, facing: 1 }),
      'P2', { x: 320, y: 160, facing: -1 });
    expect(botItemIntent(placed, 'P1', seedFor(placed, 'P1', 'collector'))).toBeNull();
  });
});

describe('bot footwork and reactions', () => {
  it('walks out of the shelf collapse area while the warning still runs', () => {
    const hazard = arenaRules('kkauppa').hazard!;
    let state = createState({ ids: ids(2), phase: 'fighting', arena: 'kkauppa' });
    state = patch(patch(state, 'P1', { x: 100, y: 128 }), 'P2', { x: 150, y: 128 });
    state = { ...state, tick: hazardWarningStart(hazard) };
    while (state.tick < hazardActiveStart(hazard)) state = step(state, botInputs(state, ids(2), SEED));
    for (const f of state.fighters) expect(isInsideHazardBand(f.y, hazard.band), f.id).toBe(false);
  });

  it('walks back into the shrunken deathmatch zone', () => {
    const range = zoneRangeForStage(ZONE_STAGES.length - 1);
    let state = createState({ ids: ids(2), phase: 'fighting', mode: 'deathmatch' });
    state = patch(patch(state, 'P1', { x: 30, y: 150 }), 'P2', { x: 50, y: 150 });
    state = { ...state, tick: ZONE_STAGES.at(-1)!.startTick };
    for (let tick = 0; tick < 120; tick++) state = step(state, botInputs(state, ids(2), SEED));
    for (const f of state.fighters) expect(f.x, f.id).toBeGreaterThan(range.minX);
  });

  it('spreads out bots standing on top of each other', () => {
    let state = createState(ids(4), 'fighting');
    for (const id of ids(4)) state = patch(state, id, { x: 190, y: 164 });
    for (let tick = 0; tick < 45; tick++) state = step(state, botInputs(state, ids(4), SEED));
    const spots = new Set(state.fighters.map(f => `${Math.round(f.x / 12)},${Math.round(f.y / 8)}`));
    expect(spots.size).toBeGreaterThanOrEqual(3);
  });

  it('notices a thrown item only after its reaction time, then steps out of line', () => {
    const base = createState(ids(2), 'fighting');
    const flying: SimObject = { id: 'O1', kind: 'bottle', x: 120, y: 160, z: 26, state: 'airborne', holder: 'P1', vx: 3, vz: 1.5 };
    const state = patch(patch({ ...base, objects: [flying] }, 'P1', { x: 100, y: 160, facing: 1 }),
      'P2', { x: 170, y: 160, facing: -1 });
    const dodger = seedFor(state, 'P2', 'dodger');
    let dodged = 0;
    for (let tick = 0; tick < 40; tick++) {
      // Different item numbers are different throws, each with its own answer.
      const objects = [{ ...flying, id: `O${tick + 1}` }];
      if (botInput({ ...state, objects }, 'P2', dodger).moveY !== 0) dodged++;
    }
    expect(dodged).toBeGreaterThan(10);
    expect(dodged).toBeLessThan(40);
  });

  it('dodges a thrown item also on its way to fetch another', () => {
    const base = createState(ids(2), 'fighting');
    const state = patch(patch({ ...base }, 'P1', { x: 60, y: 160, facing: 1 }), 'P2', { x: 170, y: 160, facing: -1 });
    const wanted = bottle(140, 160);
    const flying: SimObject = { id: 'O2', kind: 'bottle', x: 120, y: 160, z: 26, state: 'airborne', holder: 'P1', vx: 3, vz: 1.5 };
    const dodger = seedFor(state, 'P2', 'dodger');
    expect(botInput({ ...state, objects: [wanted] }, 'P2', dodger).moveY).toBe(0);
    let dodged = 0;
    for (let tick = 0; tick < 40; tick++) {
      const sample = { ...state, objects: [wanted, { ...flying, id: `O${tick + 2}` }] };
      expect(botItemIntent(sample, 'P2', dodger)).toEqual({ action: 'fetch', objectId: 'O1' });
      if (botInput(sample, 'P2', dodger).moveY !== 0) dodged++;
    }
    expect(dodged).toBeGreaterThan(10);
  });

  it('does not guard a strike before it could have seen it', () => {
    let state = createState(ids(2), 'fighting');
    state = patch(patch(state, 'P1', { x: 100, y: 160, facing: 1 }), 'P2', { x: 126, y: 160, facing: -1 });
    // A kick that started this very tick.
    state = patch(state, 'P1', { attackMove: 'kick', attackFrames: 29, attackCooldown: 29 });
    for (let seed = 1; seed < 200; seed++) {
      const input = botInput(state, 'P2', seed);
      expect(input.punch && input.jump, `seed ${seed}`).toBeFalsy();
    }
  });
});

describe('lively bot determinism', () => {
  it('continues a restored snapshot exactly like the original in every mode and arena', () => {
    for (const setup of comparisonSetups()) {
      let { state, ids: roster } = botMatchState(setup);
      for (let tick = 0; tick < 700 && state.phase !== 'results'; tick++) state = step(state, botInputs(state, roster, setup.seed));
      let restored = decodeStateSnapshot(encodeStateSnapshot({ version: 1, state })).state;
      for (let tick = 0; tick < 300 && state.phase !== 'results'; tick++) {
        const inputs = botInputs(state, roster, setup.seed);
        expect(botInputs(restored, roster, setup.seed), `${setup.mode} ${setup.arena} ${tick}`).toEqual(inputs);
        state = step(state, inputs);
        restored = step(restored, inputs);
      }
    }
  }, 60_000);
});
