/**
 * Which knockdown animation a fighter is in, read from the simulation state.
 *
 * The tags `knockdown`, `down` and `getup` are the contract for the art. Until a
 * fighter has that art, `KNOCKDOWN_FALLBACK_POSE` shows the existing hit and KO
 * frames. Presentation only: nothing here changes the state.
 */
import { KNOCKDOWN_TICKS } from '../simulation/step';
import type { Fighter } from '../simulation/types';
import type { FighterPose } from './fighterSprites';

export type KnockdownTag = 'knockdown' | 'down' | 'getup';

/** How long the fall and the get-up are shown; neither changes the rules. */
const FALL_TICKS = 12;
const GETUP_TICKS = 18;

export const KNOCKDOWN_FALLBACK_POSE: Readonly<Record<KnockdownTag, FighterPose>> = {
  knockdown: 'hit', down: 'ko', getup: 'hit',
};

export function knockdownTag(fighter: Pick<Fighter, 'downTicks' | 'z'>): KnockdownTag | undefined {
  const left = fighter.downTicks ?? 0;
  if (left <= 0) return undefined;
  if (fighter.z > 0 || KNOCKDOWN_TICKS - left < FALL_TICKS) return 'knockdown';
  return left <= GETUP_TICKS ? 'getup' : 'down';
}
