/**
 * The least of a Phaser scene the arena telegraph needs when only its sounds are
 * of interest: every drawing call is accepted and no event art is ever loaded.
 */
import { ArenaTelegraphPresentation } from '../src/game/presentation/arenaTelegraph';
import type { AudioCue } from '../src/game/presentation/audio/cueBridge';

function drawable(): object {
  const self: object = new Proxy({}, { get: () => () => self });
  return self;
}

export function soundTelegraph(play: (cue: AudioCue) => void): ArenaTelegraphPresentation {
  const scene = {
    add: { graphics: drawable, text: drawable },
    textures: { exists: () => false },
    load: { image: () => undefined, start: () => undefined },
  };
  return new ArenaTelegraphPresentation(scene as unknown as ConstructorParameters<typeof ArenaTelegraphPresentation>[0], play);
}
