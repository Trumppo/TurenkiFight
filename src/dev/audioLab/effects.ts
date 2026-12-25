/** Option C of the listening page: the layered effects the owner chose, now the game's own. */
import { CUE_SOUNDS } from '../../game/presentation/audio/soundBank';
import { renderLayers, type Layer } from '../../game/presentation/audio/synthKit';

export type EffectId = 'punch' | 'heavy' | 'throw' | 'ko';

export const EFFECT_LAYERS: Readonly<Record<EffectId, readonly Layer[]>> = {
  punch: CUE_SOUNDS.hit.layers,
  heavy: CUE_SOUNDS['heavy-hit'].layers,
  throw: CUE_SOUNDS['body-throw'].layers,
  ko: CUE_SOUNDS.ko.layers,
};

export function renderEffect(id: EffectId): Float32Array {
  return renderLayers(EFFECT_LAYERS[id]);
}
