import { describe, expect, it } from 'vitest';
import { botInputs } from '../src/game/input/botPolicy';
import { LOOK_IDS, lookArchetypes, lookSpecials } from '../src/game/session/playerIdentity';
import { STANDING_THROW_DAMAGE } from '../src/game/simulation/closeCombat';
import { ITEM_RULES } from '../src/game/simulation/items';
import {
  addMatchStats, createMatchStats, recordTick, statAwards, STAT_KEYS, type FighterStats, type MatchStats,
} from '../src/game/simulation/matchStats';
import { createState, MOVES, step } from '../src/game/simulation/step';
import type { Fighter, GameState, ModeId, ObjectKind, PlayerInput } from '../src/game/simulation/types';

const idle = (playerId: string): PlayerInput => ({ playerId, moveX: 0, moveY: 0, jump: false });
const press = (playerId: string, buttons: Partial<PlayerInput>): PlayerInput => ({ ...idle(playerId), ...buttons });
const fighter = (state: GameState, id: string): Fighter => state.fighters.find(f => f.id === id)!;

/** P1 at x=150 facing right, P2 `offset` px in front, facing back. */
function duel(offset = 26): GameState {
  const state = createState({ ids: ['P1', 'P2'], phase: 'fighting', items: false });
  Object.assign(state.fighters[0]!, { x: 150, y: 164, facing: 1 });
  Object.assign(state.fighters[1]!, { x: 150 + offset, y: 164, facing: -1 });
  return state;
}

function run(start: GameState, ticks: number, script: (tick: number) => PlayerInput[] = () => []) {
  let state = start;
  const stats = createMatchStats(start);
  for (let tick = 0; tick < ticks; tick++) {
    const next = step(state, script(tick));
    recordTick(stats, state, next);
    state = next;
  }
  return { state, stats };
}

const once = (playerId: string, buttons: Partial<PlayerInput>) =>
  (tick: number) => [tick === 0 ? press(playerId, buttons) : idle(playerId)];
const total = (stats: MatchStats, key: keyof FighterStats) =>
  Object.values(stats).reduce((sum, entry) => sum + entry[key], 0);
const item = (state: GameState, kind: ObjectKind, x: number, holder?: string) => {
  state.objects = [{ id: 'O1', kind, x, y: 164, z: holder ? 12 : 0, spawnTick: state.tick,
    state: holder ? 'held' : 'ground', ...(holder ? { holder } : {}) }];
};

describe('match statistics of one hit', () => {
  it('starts every fighter at zero', () => {
    const stats = createMatchStats(duel());
    expect(Object.keys(stats)).toEqual(['P1', 'P2']);
    expect(Object.values(stats.P1!)).toEqual(STAT_KEYS.map(() => 0));
  });

  it('counts a punch for both sides with its damage', () => {
    const { stats } = run(duel(), 40, once('P1', { punch: true }));
    expect(stats.P1).toMatchObject({ hits: 1, taken: 0, damage: MOVES.punch.damage, blocks: 0 });
    expect(stats.P2).toMatchObject({ hits: 0, taken: 1, damage: 0 });
  });

  it('counts a knockout once and only the health that was left', () => {
    const start = duel();
    fighter(start, 'P2').health = 4;
    const { stats } = run(start, 60, once('P1', { punch: true }));
    expect(stats.P1).toMatchObject({ kos: 1, damage: 4, hits: 1 });
  });

  it('counts a blocked strike for the guard and nothing for the attacker', () => {
    const { stats, state } = run(duel(), 60, tick =>
      [tick === 2 ? press('P1', { punch: true }) : idle('P1'), tick === 0 ? press('P2', { punch: true, jump: true }) : idle('P2')]);
    expect(fighter(state, 'P2').health).toBe(100);
    expect(stats.P2).toMatchObject({ blocks: 1, taken: 0 });
    expect(stats.P1).toMatchObject({ hits: 0, damage: 0, blocks: 0 });
  });

  it('counts a special move once when it starts, hit stop included', () => {
    const start = createState({ ids: ['P1', 'P2'], phase: 'fighting', items: false, specials: { P1: 'spin' } });
    Object.assign(start.fighters[0]!, { x: 150, y: 164, facing: 1 });
    Object.assign(start.fighters[1]!, { x: 170, y: 164, facing: -1 });
    const { stats } = run(start, 130, once('P1', { kick: true, jump: true }));
    expect(stats.P1!.specials).toBe(1);
    expect(stats.P1!.hits).toBeGreaterThanOrEqual(1);
    expect(stats.P1!.damage).toBe(100 - fighter(run(start, 130, once('P1', { kick: true, jump: true })).state, 'P2').health);
  });
});

describe('items and throws', () => {
  it('counts a pickup once', () => {
    const start = duel(120);
    item(start, 'bottle', 150);
    const { stats } = run(start, 20);
    expect(stats.P1!.items).toBe(1);
    expect(stats.P2!.items).toBe(0);
  });

  it('counts a thrown item and its damage', () => {
    const start = duel(60);
    item(start, 'bottle', 150, 'P1');
    const { stats } = run(start, 90, once('P1', { punch: true, kick: true }));
    expect(stats.P1).toMatchObject({ throws: 1, hits: 1, damage: ITEM_RULES.bottle.throwDamage, items: 0 });
  });

  it('counts a point-blank throw that leaves the hand and hits on one tick', () => {
    const start = duel(10);
    item(start, 'bottle', 150, 'P1');
    const { stats } = run(start, 90, once('P1', { punch: true, kick: true }));
    expect(stats.P1).toMatchObject({ throws: 1, hits: 1 });
  });

  it('counts a thrown item stopped by a guard', () => {
    const start = duel(60);
    item(start, 'bottle', 150, 'P1');
    const { stats, state } = run(start, 90, tick =>
      [tick === 0 ? press('P1', { punch: true, kick: true }) : idle('P1'), tick === 6 ? press('P2', { punch: true, jump: true }) : idle('P2')]);
    expect(fighter(state, 'P2').health).toBe(100);
    expect(stats.P1).toMatchObject({ throws: 1, hits: 0 });
    expect(stats.P2!.blocks).toBe(1);
  });

  it('counts a standing throw, also a lethal one', () => {
    const chord = once('P1', { punch: true, kick: true });
    const alive = run(duel(14), 90, chord).stats;
    expect(alive.P1).toMatchObject({ throws: 1, hits: 1, damage: STANDING_THROW_DAMAGE });
    const start = duel(14);
    fighter(start, 'P2').health = 2;
    expect(run(start, 90, chord).stats.P1).toMatchObject({ throws: 1, kos: 1, damage: 2 });
  });

  it('counts a body throw', () => {
    const start = duel(14);
    fighter(start, 'P2').downTicks = 72;
    const { stats } = run(start, 120, once('P1', { punch: true, kick: true }));
    expect(stats.P1).toMatchObject({ throws: 1, hits: 0 });
  });
});

describe('whole bot matches', () => {
  const play = (mode: ModeId, seed: number) => {
    const ids = ['P1', 'P2', 'P3', 'P4'];
    const look = (id: string) => LOOK_IDS[(Number(id.slice(1)) - 1 + seed) % LOOK_IDS.length]!;
    let state = createState({ ids, ...(mode === 'score-brawl' ? {} : { mode }), durationMinutes: 2,
      archetypes: lookArchetypes(ids, look), specials: lookSpecials(ids, look) });
    const stats = createMatchStats(state);
    let hits = 0; let knockouts = 0; let lost = 0;
    for (let tick = 0; tick < 7400 && state.phase !== 'results'; tick++) {
      const inputs = botInputs(state, ids, seed);
      const before = JSON.stringify(state);
      const next = step(state, inputs);
      const bytes = JSON.stringify(next);
      recordTick(stats, state, next);
      // Observing changes neither state.
      if (tick % 500 === 0) expect([JSON.stringify(state), JSON.stringify(next)]).toEqual([before, bytes]);
      hits += next.events.filter(event => event.type === 'HitLanded').length;
      knockouts += next.events.filter(event => event.type === 'Knockout').length;
      for (const target of new Set(next.events.filter(e => e.type === 'HitLanded').map(e => e.target!))) {
        lost += fighter(state, target).health - fighter(next, target).health;
      }
      state = next;
    }
    return { state, stats, hits, knockouts, lost };
  };

  it.each(['score-brawl', 'deathmatch'] as const)('agree with the events of %s', mode => {
    const sums = [1, 2, 3].map(seed => {
      const { state, stats, hits, knockouts, lost } = play(mode, seed);
      expect(total(stats, 'hits')).toBe(hits);
      expect(total(stats, 'taken')).toBe(hits);
      expect(total(stats, 'kos')).toBe(knockouts);
      for (const f of state.fighters) expect(stats[f.id]!.kos).toBe(f.koCount);
      // Zone or hazard damage on the same tick is credited to nobody.
      expect(total(stats, 'damage')).toBeLessThanOrEqual(lost);
      expect(total(stats, 'damage')).toBeGreaterThan(lost * 0.9);
      return stats;
    });
    for (const key of ['hits', 'damage', 'throws', 'specials', 'items', 'kos'] as const) {
      expect(sums.reduce((sum, stats) => sum + total(stats, key), 0), key).toBeGreaterThan(0);
    }
  }, 60_000);

  it('leaves the wave enemies out', () => {
    const state = createState({ ids: ['P1', 'P2', 'P3'], mode: 'wave', teams: { P1: 'players', P2: 'enemies', P3: 'enemies' } });
    expect(Object.keys(createMatchStats(state))).toEqual(['P1']);
  });
});

describe('totals and awards', () => {
  const entry = (values: Partial<FighterStats>): FighterStats =>
    ({ ...Object.fromEntries(STAT_KEYS.map(key => [key, 0])) as FighterStats, ...values });

  it('adds a match to a series without changing either', () => {
    const series = { P1: entry({ hits: 2 }) };
    const match = { P1: entry({ hits: 3, kos: 1 }), P2: entry({ blocks: 4 }) };
    expect(addMatchStats(series, match)).toEqual({ P1: entry({ hits: 5, kos: 1 }), P2: entry({ blocks: 4 }) });
    expect(series.P1.hits).toBe(2);
    expect(match.P1.hits).toBe(3);
  });

  it('names the leaders, shares a tie of two and skips what nobody did or all did alike', () => {
    const awards = statAwards({
      P1: entry({ throws: 3, blocks: 2, damage: 50 }),
      P2: entry({ blocks: 2, damage: 80 }),
      P3: entry({ damage: 10 }),
    });
    const by = new Map(awards.map(award => [award.title, award]));
    expect(by.get('HEITTOKONE')).toMatchObject({ playerIds: ['P1'], value: 3 });
    expect(by.get('MUURI')).toMatchObject({ playerIds: ['P1', 'P2'], value: 2 });
    expect(by.get('JYRÄ')).toMatchObject({ playerIds: ['P2'], value: 80 });
    expect(awards.some(award => award.title === 'TYRMÄÄJÄ')).toBe(false);
    expect(statAwards({ P1: entry({ kos: 1 }), P2: entry({ kos: 1 }), P3: entry({ kos: 1 }) })).toEqual([]);
    expect(statAwards({ P1: entry({ kos: 1 }) })).toEqual([]);
  });
});
