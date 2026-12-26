import { botInputs } from '../src/game/input/botPolicy';
import { LOOK_ARCHETYPES, LOOK_IDS, LOOK_SPECIALS, type LookId } from '../src/game/session/playerIdentity';
import { modeRules, modeWinner } from '../src/game/simulation/modes';
import { COUNTDOWN_TICKS, createState, MATCH_TICKS, step } from '../src/game/simulation/step';
import type { ArenaId, ModeId } from '../src/game/simulation/types';

/**
 * Bot matches between costumes: each brings its fighter type and special move.
 * Every costume visits every slot equally often, and bot personalities follow
 * the slot and the seed, so neither favours a costume.
 */
export type CostumeSetup = { mode: ModeId; arena?: ArenaId; looks: readonly LookId[]; seed: number };

export type CostumeTally = {
  entries: number;
  /** Outright wins; a draw credits nobody. */
  wins: number;
  /** Times the special move was started, and hits it landed. */
  uses: number;
  specialHits: number;
  /** All hits landed. */
  hits: number;
};

export type CostumeBalance = { matches: number; draws: number; byLook: Record<LookId, CostumeTally> };

export function measureCostumes(setups: readonly CostumeSetup[], specials = true): CostumeBalance {
  const byLook = Object.fromEntries(LOOK_IDS.map(id =>
    [id, { entries: 0, wins: 0, uses: 0, specialHits: 0, hits: 0 }])) as Record<LookId, CostumeTally>;
  let draws = 0;
  for (const { mode, arena, looks, seed } of setups) {
    const ids = looks.map((_, index) => `P${index + 1}`);
    const lookOf = new Map(ids.map((id, index) => [id, looks[index]!]));
    let state = createState({
      ids, mode, ...(arena ? { arena } : {}),
      archetypes: Object.fromEntries(ids.map(id => [id, LOOK_ARCHETYPES[lookOf.get(id)!]])),
      ...(specials ? { specials: Object.fromEntries(ids.map(id => [id, LOOK_SPECIALS[lookOf.get(id)!]])) } : {}),
    });
    for (let tick = 0; tick < COUNTDOWN_TICKS + MATCH_TICKS + 10 && state.phase !== 'results'; tick++) {
      const before = state;
      state = step(state, botInputs(state, ids, seed));
      for (const [index, fighter] of state.fighters.entries()) {
        if (fighter.special && fighter.attackMove === fighter.special && before.fighters[index]!.attackMove !== fighter.special) {
          byLook[lookOf.get(fighter.id)!].uses++;
        }
      }
      for (const event of state.events) {
        if (event.type !== 'HitLanded') continue;
        const tally = byLook[lookOf.get(event.attacker!)!];
        tally.hits++;
        if (event.move === state.fighters.find(f => f.id === event.attacker)!.special) tally.specialHits++;
      }
    }
    if (state.phase !== 'results') throw new Error('Match did not end');
    const winner = modeWinner(state.fighters, modeRules(mode));
    if (winner === null) draws++;
    for (const fighter of state.fighters) {
      const tally = byLook[lookOf.get(fighter.id)!];
      tally.entries++;
      if (fighter.id === winner) tally.wins++;
    }
  }
  return { matches: setups.length, draws, byLook };
}

export function mergeCostumes(parts: readonly CostumeBalance[]): CostumeBalance {
  const total: CostumeBalance = measureCostumes([]);
  for (const part of parts) {
    total.matches += part.matches;
    total.draws += part.draws;
    for (const id of LOOK_IDS) {
      for (const key of Object.keys(total.byLook[id]) as (keyof CostumeTally)[]) total.byLook[id][key] += part.byLook[id][key];
    }
  }
  return total;
}

const MODES: readonly ModeId[] = ['score-brawl', 'last-man-standing', 'deathmatch'];
const ARENAS: readonly (ArenaId | undefined)[] = [undefined, 'mesku', 'kkauppa', 'tyovaentalo'];
/** A spread of slot orders: every rotation, forwards, backwards and interleaved. */
const orders = (): LookId[][] => [1, 3, 5, 7].flatMap(stride => LOOK_IDS.map((_, start) =>
  LOOK_IDS.map((__, slot) => LOOK_IDS[(start + slot * stride) % 8]!)));

/** Eight players, one of each costume, in every free-for-all mode and arena. */
export function costumeCrowdSetups(rounds: number, arenas = ARENAS, firstSeed = 1): CostumeSetup[] {
  const setups: CostumeSetup[] = [];
  let seed = firstSeed;
  for (let round = 0; round < rounds; round++) {
    for (const mode of MODES) {
      for (const arena of arenas) {
        for (const looks of orders()) setups.push({ mode, ...(arena ? { arena } : {}), looks, seed: seed++ });
      }
    }
  }
  return setups;
}

/** Every pair of costumes one against one, both slot orders. */
export function costumeDuelSetups(rounds: number, arenas = ARENAS, firstSeed = 1): CostumeSetup[] {
  const setups: CostumeSetup[] = [];
  let seed = firstSeed;
  for (let round = 0; round < rounds; round++) {
    for (const mode of MODES) {
      for (const arena of arenas) {
        for (const [index, a] of LOOK_IDS.entries()) {
          for (const b of LOOK_IDS.slice(index + 1)) {
            setups.push({ mode, ...(arena ? { arena } : {}), looks: [a, b], seed });
            setups.push({ mode, ...(arena ? { arena } : {}), looks: [b, a], seed: seed++ });
          }
        }
      }
    }
  }
  return setups;
}
