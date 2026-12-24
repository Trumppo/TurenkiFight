import { botInputs } from '../src/game/input/botPolicy';
import { modeRules, modeWinner } from '../src/game/simulation/modes';
import { COUNTDOWN_TICKS, MATCH_TICKS, createState, step } from '../src/game/simulation/step';
import { ITEM_LIFETIME_TICKS } from '../src/game/simulation/items';
import type { ArenaId, GameState, ModeId, ObjectKind, SimObject } from '../src/game/simulation/types';

/**
 * How strong each item is: one-on-one bot matches in which one side always has
 * the item (a new one as soon as it is gone) and the other never gets one. That
 * is far more than a match offers, so it shows an item at its strongest. The
 * armed side takes both slots equally often.
 */
export type ItemStrength = { matches: number; wins: number; losses: number; dealt: number; taken: number };

export type ItemMatchSetup = { mode: ModeId; arena?: ArenaId; seed: number; armed: 0 | 1 };

export function itemSetups(seeds: number): ItemMatchSetup[] {
  const setups: ItemMatchSetup[] = [];
  const arenas: (ArenaId | undefined)[] = [undefined, 'mesku', 'kkauppa', 'tyovaentalo'];
  let seed = 1;
  for (let round = 0; round < seeds; round++) {
    for (const mode of ['score-brawl', 'last-man-standing', 'deathmatch'] as const) {
      for (const arena of arenas) {
        for (const armed of [0, 1] as const) setups.push({ mode, ...(arena ? { arena } : {}), seed, armed });
        seed++;
      }
    }
  }
  return setups;
}

/** Keeps the armed fighter supplied and takes loose items away. */
function supply(state: GameState, kind: ObjectKind, armed: string): void {
  const kept = (state.objects ?? []).filter(object =>
    object.state === 'airborne' || (object.state === 'held' && object.holder === armed));
  const fighter = state.fighters.find(f => f.id === armed)!;
  if (!kept.length && !fighter.eliminated && !fighter.koTimer && !fighter.downTicks && fighter.health > 0) {
    const fresh: SimObject = {
      id: 'O1', kind, x: fighter.x, y: fighter.y, z: 12, state: 'held', holder: armed,
      expiresAt: state.tick + ITEM_LIFETIME_TICKS,
    };
    kept.push(fresh);
  }
  if (kept.length) state.objects = kept;
  else delete state.objects;
}

export function measureItem(kind: ObjectKind, setups: readonly ItemMatchSetup[]): ItemStrength {
  const total: ItemStrength = { matches: setups.length, wins: 0, losses: 0, dealt: 0, taken: 0 };
  const ids = ['P1', 'P2'];
  for (const { mode, arena, seed, armed } of setups) {
    let state = createState({ ids, mode, items: false, ...(arena ? { arena } : {}) });
    for (let tick = 0; tick < COUNTDOWN_TICKS + MATCH_TICKS + 10 && state.phase !== 'results'; tick++) {
      if (state.phase === 'fighting') supply(state, kind, ids[armed]!);
      state = step(state, botInputs(state, ids, seed));
    }
    const winner = modeWinner(state.fighters, modeRules(mode));
    if (winner === ids[armed]) total.wins++;
    else if (winner !== null) total.losses++;
    total.taken += state.fighters[armed]!.hitsReceived;
    total.dealt += state.fighters[1 - armed]!.hitsReceived;
  }
  return total;
}
