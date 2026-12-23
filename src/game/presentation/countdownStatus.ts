import { TICK_RATE } from '../simulation/step';
import type { GameState } from '../simulation/types';

/** The HUD status line during the opening countdown, shared by local and online play. */
export function countdownStatus(
  state: Pick<GameState, 'countdownTicks'>,
  modeName: string | undefined,
): { short: string; full: string } {
  const short = `START ${Math.ceil(state.countdownTicks / TICK_RATE)}`;
  return { short, full: modeName ? `${short} · ${modeName.toUpperCase()}` : short };
}
