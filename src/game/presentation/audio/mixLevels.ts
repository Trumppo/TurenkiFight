import type { AudioCue } from './cueBridge';

/**
 * One table for every mix level, so the balance can be tuned without touching the director.
 * Levels are linear gain. Cues (soundBank levels) feed the effects bus, songs (soundRenderer
 * loudness) feed the music bus, and both feed the player-controlled master gain and then the
 * soft limiter.
 */
export type MusicScene = 'lobby' | 'fight' | 'results';

export const DEFAULT_MASTER_VOLUME = 0.55;
export const SFX_BUS_LEVEL = 0.8;
export const MUSIC_BUS_LEVEL = 0.9;

/** The level of the music in each scene; only the bus moves, the loop is not restarted. */
export const MUSIC_SCENE_LEVELS: Readonly<Record<MusicScene, number>> = {
  lobby: 1,
  fight: 0.65,
  results: 0.22,
};

/**
 * The arena's background loop: whole-loop RMS of the rendered samples, then its own bus. In a
 * fight it lies over 9 dB under the music, and it shares master volume, mute and hidden page.
 */
export const AMBIENCE_LOUDNESS = 0.02;
export const AMBIENCE_BUS_LEVEL = 1;
export const AMBIENCE_SCENE_LEVELS: Readonly<Record<MusicScene, number>> = { lobby: 0.7, fight: 1, results: 0.5 };
export const AMBIENCE_FADE_SECONDS = 1;

/** Shouts at once; a knockout may be one more. */
export const SHOUT_VOICES = 2;

/** Time constant of a music level change, long enough to be heard as a fade and not a cut. */
export const MUSIC_FADE_SECONDS = 0.25;

/** The new match song rises over this while the old one fades out. */
export const SONG_CHANGE_SECONDS = 0.4;

/** Everything below this passes the output limiter unchanged; above it the signal bends. */
export const LIMITER_KNEE = 0.7;
/** The limiter's output never passes this, however many sounds overlap. */
export const LIMITER_CEILING = 0.98;
/** The largest summed level the limiter still shapes, in multiples of full scale. */
export const LIMITER_RANGE = 4;

/** Who gives way when many effects overlap: movement first, announcements last. */
export type CuePriority = 'low' | 'normal' | 'high';

/** A cue of a priority starts only while fewer than this many effects are playing. */
export const VOICE_CAPS: Readonly<Record<CuePriority, number>> = { low: 6, normal: 10, high: 12 };

/** `voices`: how many of one cue may overlap. `gap`: seconds before it may start again. */
export type CueLimit = { readonly priority: CuePriority; readonly voices: number; readonly gap: number };

const low = (voices: number, gap = 0.05): CueLimit => ({ priority: 'low', voices, gap });
const normal = (voices: number, gap = 0.035): CueLimit => ({ priority: 'normal', voices, gap });
const high = (voices: number, gap = 0.05): CueLimit => ({ priority: 'high', voices, gap });

export const CUE_LIMITS: Readonly<Record<AudioCue, CueLimit>> = {
  jump: low(2), land: low(2), guard: low(2), grab: low(2), join: low(2), 'item-pickup': low(2), 'item-expire': low(1),
  hit: normal(3), kick: normal(3), 'heavy-hit': normal(2), 'racket-hit': normal(2), block: normal(2),
  'body-throw': normal(2), 'body-land': normal(2), knockdown: normal(2), respawn: normal(2),
  'item-throw': normal(2), 'item-break': normal(2), 'shop-bell': normal(1), 'station-train': normal(1),
  // Arena event warnings and passes: a warning must be heard over a brawl.
  'train-horn': high(1), 'letka-call': high(1), 'moped-buzz': high(1), 'school-bell': high(1),
  'shunt-whistle': high(1),
  'train-pass': normal(1), 'letka-stomp': normal(1), 'moped-pass': normal(1), 'rush-feet': normal(1),
  'train-leave': normal(1), 'letka-leave': normal(1), 'moped-leave': normal(1), 'rush-leave': normal(1),
  'umbrella-hit': normal(2), 'broom-hit': normal(2), 'chair-crash': normal(2), 'crate-clatter': normal(2),
  // Each recharges for eight seconds, so two of one kind at once is plenty.
  'special-spin': normal(2), 'special-pounce': normal(2), 'special-quake': normal(2), 'special-staff': normal(2),
  'special-whistle': normal(2), 'special-handbag': normal(2), 'special-slide': normal(2), 'special-rush': normal(2),
  ko: high(2), 'match-start': high(1), 'time-warning': high(1), 'match-end': high(1), 'call-start': high(1),
  victory: high(1), defeat: high(1), confirm: high(1),
};
