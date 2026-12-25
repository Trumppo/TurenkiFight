/**
 * Can one player clear the three waves? P1 is played by the normal bot, whatever
 * the match's difficulty, standing in for a person; every other slot is what the
 * match gives it.
 */
import { botInput } from '../src/game/input/botPolicy';
import { createState, step } from '../src/game/simulation/step';
import type { BotDifficulty } from '../src/game/simulation/matchOptions';
import type { MatchDurationMinutes } from '../src/game/simulation/modes';
import type { ArenaId, GameState, Team } from '../src/game/simulation/types';

export type SoloSetup = {
  seed: number;
  /** Enemy slots, the rest of the roster. */
  enemies: number;
  /** Bot allies on the player's side, as an online room can have. */
  allies?: number;
  difficulty?: BotDifficulty;
  minutes?: MatchDurationMinutes;
  items?: boolean;
  hazards?: boolean;
  arena?: ArenaId;
};

export type SoloResult = {
  cleared: boolean;
  /** Waves cleared, 0..3. */
  waves: number;
  seconds: number;
  /** Times P1 was knocked out. */
  falls: number;
};

export function playSolo(setup: SoloSetup): SoloResult {
  const { seed, enemies, allies = 0, difficulty = 'normal', minutes = 2 } = setup;
  const ids = Array.from({ length: 1 + allies + enemies }, (_, index) => `P${index + 1}`);
  const teams = Object.fromEntries(ids.map((id, index) => [id, index <= allies ? 'players' : 'enemies'])) as Record<string, Team>;
  let state: GameState = createState({
    ids, teams, mode: 'wave', phase: 'countdown', durationMinutes: minutes, botDifficulty: difficulty,
    items: setup.items, hazards: setup.hazards, ...(setup.arena ? { arena: setup.arena } : {}),
  });
  let falls = 0;
  while (state.phase !== 'results') {
    const inputs = ids.map(id => botInput(id === 'P1' ? { ...state, botDifficulty: undefined } : state, id, seed));
    const before = state.fighters[0]!.koTimer;
    state = step(state, inputs);
    if (!before && state.fighters[0]!.koTimer) falls++;
  }
  const waves = state.wave!.index;
  return { cleared: waves >= 3, waves, seconds: (minutes * 3600 - state.remainingTicks) / 60, falls };
}

export type SoloSummary = { matches: number; cleared: number; meanWaves: number; medianSeconds: number; meanFalls: number };

export function summarise(setup: Omit<SoloSetup, 'seed'>, seeds: number, first = 1): SoloSummary {
  const results = Array.from({ length: seeds }, (_, index) => playSolo({ ...setup, seed: first + index }));
  const won = results.filter(result => result.cleared).map(result => result.seconds).sort((a, b) => a - b);
  const mean = (values: number[]) => Math.round(values.reduce((sum, value) => sum + value, 0) / values.length * 100) / 100;
  return {
    matches: seeds,
    cleared: won.length,
    meanWaves: mean(results.map(result => result.waves)),
    medianSeconds: won.length ? Math.round(won[Math.floor(won.length / 2)]!) : 0,
    meanFalls: mean(results.map(result => result.falls)),
  };
}
