import { botInputs } from '../src/game/input/botPolicy';
import { ARCHETYPE_IDS, type ArchetypeId } from '../src/game/simulation/archetypes';
import { modeRules, modeWinner } from '../src/game/simulation/modes';
import { COUNTDOWN_TICKS, MATCH_TICKS, createState, step } from '../src/game/simulation/step';
import type { ArenaId, ModeId } from '../src/game/simulation/types';

/**
 * Bot matches for comparing fighter types. Only the types differ between the
 * entrants: every type visits every slot equally often, and bot personalities
 * follow the slot and the seed, so neither favours a type.
 */
export type BalanceSetup = { mode: ModeId; arena?: ArenaId; types: readonly ArchetypeId[]; seed: number };

export type TypeTally = {
  /** Fighter appearances. */
  entries: number;
  /** Outright wins; a draw credits nobody. */
  wins: number;
  hits: number;
  knockouts: number;
  timesHit: number;
};

export type Balance = { matches: number; draws: number; byType: Record<ArchetypeId, TypeTally> };

export function measureBalance(setups: readonly BalanceSetup[]): Balance {
  const byType = Object.fromEntries(ARCHETYPE_IDS.map(id =>
    [id, { entries: 0, wins: 0, hits: 0, knockouts: 0, timesHit: 0 }])) as Record<ArchetypeId, TypeTally>;
  let draws = 0;
  for (const { mode, arena, types, seed } of setups) {
    const ids = types.map((_, index) => `P${index + 1}`);
    let state = createState({
      ids, mode, ...(arena ? { arena } : {}),
      archetypes: Object.fromEntries(ids.map((id, index) => [id, types[index]!])),
    });
    for (let tick = 0; tick < COUNTDOWN_TICKS + MATCH_TICKS + 10 && state.phase !== 'results'; tick++) {
      state = step(state, botInputs(state, ids, seed));
    }
    if (state.phase !== 'results') throw new Error('Match did not end');
    const winner = modeWinner(state.fighters, modeRules(mode));
    if (winner === null) draws++;
    state.fighters.forEach((fighter, index) => {
      const tally = byType[types[index]!];
      tally.entries++;
      if (fighter.id === winner) tally.wins++;
      tally.hits += fighter.score;
      tally.knockouts += fighter.koCount;
      tally.timesHit += fighter.hitsReceived;
    });
  }
  return { matches: setups.length, draws, byType };
}

const MODES: readonly ModeId[] = ['score-brawl', 'last-man-standing', 'deathmatch'];
const ARENAS: readonly (ArenaId | undefined)[] = [undefined, 'mesku', 'kkauppa', 'tyovaentalo'];

const permutations = <T>(items: readonly T[]): T[][] => items.length < 2 ? [[...items]]
  : items.flatMap((item, index) => permutations(items.filter((_, i) => i !== index)).map(rest => [item, ...rest]));

/** One of each type in every slot order, in every free-for-all mode and arena. */
export function freeForAllSetups(seeds: number, arenas = ARENAS): BalanceSetup[] {
  const setups: BalanceSetup[] = [];
  let seed = 1;
  for (let round = 0; round < seeds; round++) {
    for (const mode of MODES) {
      for (const arena of arenas) {
        for (const types of permutations(ARCHETYPE_IDS)) setups.push({ mode, ...(arena ? { arena } : {}), types, seed: seed++ });
      }
    }
  }
  return setups;
}

/**
 * Eight players, two of each type: one full slot order in P1-P4 and another in
 * P5-P8, so every type visits every slot equally often in each mode and arena.
 */
export function crowdSetups(rounds: number, arenas = ARENAS): BalanceSetup[] {
  const orders = permutations(ARCHETYPE_IDS);
  const setups: BalanceSetup[] = [];
  let seed = 1;
  for (let round = 0; round < rounds; round++) {
    for (const mode of MODES) {
      for (const arena of arenas) {
        orders.forEach((order, i) => {
          const second = orders[(i + 5 + round * 7) % orders.length]!;
          setups.push({ mode, ...(arena ? { arena } : {}), types: [...order, ...second], seed: seed++ });
        });
      }
    }
  }
  return setups;
}

/** One against one, both slot orders. */
export function duelSetups(a: ArchetypeId, b: ArchetypeId, seeds: number, arenas = ARENAS): BalanceSetup[] {
  const setups: BalanceSetup[] = [];
  let seed = 1;
  for (let round = 0; round < seeds; round++) {
    for (const mode of MODES) {
      for (const arena of arenas) {
        setups.push({ mode, ...(arena ? { arena } : {}), types: [a, b], seed });
        setups.push({ mode, ...(arena ? { arena } : {}), types: [b, a], seed: seed++ });
      }
    }
  }
  return setups;
}
