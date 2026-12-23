/**
 * One table for every mix level, so the balance can be tuned without touching the director.
 * Levels are linear gain. Voice peaks (audioAssets) feed the effects bus, note levels
 * (musicArrangement) feed the music bus, and both feed the player-controlled master gain.
 */
export type MusicScene = 'lobby' | 'fight' | 'results';

export const DEFAULT_MASTER_VOLUME = 0.55;
export const SFX_BUS_LEVEL = 0.3;
export const MUSIC_BUS_LEVEL = 0.18;

/** The same loop keeps running in every scene; only its bus level moves. */
export const MUSIC_SCENE_LEVELS: Readonly<Record<MusicScene, number>> = {
  lobby: 1,
  fight: 0.65,
  results: 0.22,
};

/** Time constant of a music level change, long enough to be heard as a fade and not a cut. */
export const MUSIC_FADE_SECONDS = 0.25;
