import type { EndReason, ModeId } from '../../simulation/types';
import type { AudioCue } from './cueBridge';

/**
 * The phrase that follows the end horn. A wave match that ran out of time was
 * lost by the whole team; every other result, a shared first place included, is celebrated.
 */
export function resultCue(mode: ModeId | undefined, reason: EndReason | undefined): AudioCue {
  return mode === 'wave' && reason !== 'waves-cleared' ? 'defeat' : 'victory';
}
