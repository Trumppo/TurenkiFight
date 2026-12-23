import type { GameState } from './types';

/**
 * Ticks since this match was created. `state.tick` itself may carry on from
 * earlier matches (an online server addresses inputs to it), so everything a
 * match schedules (zone, hazards, item spawns, bot cadence) reads this instead.
 */
export const matchTick = (state: Pick<GameState, 'tick' | 'startTick'>): number =>
  state.tick - (state.startTick ?? 0);
