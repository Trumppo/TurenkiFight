/**
 * Which knockdown or body throw animation a fighter is in, read from the
 * simulation state.
 *
 * The tags are the contract for the art: `knockdown`, `down` and `getup` for a
 * knocked down fighter, `carried` and `thrown` for its body, and `grab`, `lift`
 * and `throw-body` for the thrower. Until a fighter has that art,
 * `KNOCKDOWN_FALLBACK_POSE` shows existing frames. Presentation only: nothing
 * here changes the state.
 */
import { throwPhase } from '../simulation/bodyThrow';
import { KNOCKDOWN_TICKS } from '../simulation/step';
import type { Fighter } from '../simulation/types';
import type { FighterPose } from './fighterSprites';

export type KnockdownTag = 'knockdown' | 'down' | 'getup' | 'grab' | 'lift' | 'throw-body' | 'carried' | 'thrown';

/** How long the fall and the get-up are shown; neither changes the rules. */
const FALL_TICKS = 12;
const GETUP_TICKS = 18;

export const KNOCKDOWN_FALLBACK_POSE: Readonly<Record<KnockdownTag, FighterPose>> = {
  knockdown: 'hit', down: 'ko', getup: 'hit',
  grab: 'punch', lift: 'idle', 'throw-body': 'punch', carried: 'ko', thrown: 'ko',
};

const THROWER_TAGS = { pickup: 'grab', carry: 'lift', recovery: 'throw-body' } as const;

export function knockdownTag(
  fighter: Pick<Fighter, 'downTicks' | 'z' | 'throwFrames' | 'carriedBy' | 'thrownBy'>,
): KnockdownTag | undefined {
  const phase = throwPhase(fighter);
  if (phase) return THROWER_TAGS[phase];
  if (fighter.carriedBy) return 'carried';
  if (fighter.thrownBy) return 'thrown';
  const left = fighter.downTicks ?? 0;
  if (left <= 0) return undefined;
  if (fighter.z > 0 || KNOCKDOWN_TICKS - left < FALL_TICKS) return 'knockdown';
  return left <= GETUP_TICKS ? 'getup' : 'down';
}
