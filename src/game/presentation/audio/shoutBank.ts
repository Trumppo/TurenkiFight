/**
 * The shouts of the eight costumes: a buzzing voice source through two vowel formants, with a
 * little breath. No words and no speech synthesis. Original work, no samples (CC0).
 */
import { LOOK_IDS, type LookId } from '../../session/playerIdentity';
import type { CueSound } from './soundBank';
import type { Layer } from './synthKit';

export const SHOUT_KINDS = ['attack', 'special', 'hit', 'ko'] as const;
export type ShoutKind = typeof SHOUT_KINDS[number];
export type ShoutId = `${LookId}-${ShoutKind}`;

/** Under every blow, so that a shout colours a fight and never leads it. */
const LEVELS: Readonly<Record<ShoutKind, number>> = { attack: 0.085, hit: 0.085, special: 0.12, ko: 0.14 };

/** First and second formant of each vowel, Hz. */
const VOWELS = {
  a: [750, 1200], o: [480, 860], u: [340, 700], e: [500, 1800], i: [320, 2200], ae: [660, 1650],
} as const;

type Vowel = keyof typeof VOWELS;
/** Vowel, start, seconds, and the pitch at the start and the end as multiples of the voice's own. */
type Syllable = readonly [Vowel, number, number, number, number];

type Voice = {
  readonly pitch: number;
  /** Size of the mouth: under 1 is bigger and darker. */
  readonly formant: number;
  readonly wave: 'saw' | 'pulse';
  readonly drive: number;
  readonly breath: number;
  readonly wobble: number;
  readonly shouts: Readonly<Record<ShoutKind, readonly Syllable[]>>;
};

const VOICES: Readonly<Record<LookId, Voice>> = {
  // RED COAT, the duellist: a crisp "ha!".
  P1: { pitch: 165, formant: 1, wave: 'saw', drive: 0.8, breath: 0.25, wobble: 0.02, shouts: {
    attack: [['a', 0, 0.13, 1.2, 0.95]], special: [['e', 0, 0.11, 1, 1.15], ['a', 0.13, 0.28, 1.45, 1.1]],
    hit: [['o', 0, 0.14, 1.05, 0.72]], ko: [['a', 0, 0.62, 1.35, 0.55]] } },
  // SUGAR SHIFT, sturdy: bright "yeah!" (voice unchanged by the costume swap).
  P2: { pitch: 215, formant: 1.08, wave: 'saw', drive: 0.4, breath: 0.2, wobble: 0.015, shouts: {
    attack: [['ae', 0, 0.12, 1, 1.25]], special: [['i', 0, 0.09, 1, 1.2], ['ae', 0.09, 0.3, 1.3, 1.5]],
    hit: [['e', 0, 0.12, 1.15, 0.8]], ko: [['ae', 0, 0.55, 1.4, 0.6]] } },
  // RED HOOD, the hulk: a low growl.
  P3: { pitch: 88, formant: 0.78, wave: 'saw', drive: 3, breath: 0.45, wobble: 0.05, shouts: {
    attack: [['o', 0, 0.18, 1.1, 0.85]], special: [['u', 0, 0.16, 0.9, 1.1], ['a', 0.17, 0.34, 1.35, 0.9]],
    hit: [['u', 0, 0.2, 1, 0.7]], ko: [['o', 0, 0.75, 1.25, 0.5]] } },
  // GREEN COAT, the old hand: a wavering "hoh".
  P4: { pitch: 122, formant: 0.92, wave: 'pulse', drive: 0.6, breath: 0.55, wobble: 0.07, shouts: {
    attack: [['o', 0, 0.16, 1.15, 1]], special: [['o', 0, 0.14, 1.1, 1.05], ['o', 0.19, 0.24, 1.3, 0.95]],
    hit: [['ae', 0, 0.17, 1.1, 0.78]], ko: [['o', 0, 0.7, 1.2, 0.6]] } },
  // STATION MASTER: two commanding syllables.
  P5: { pitch: 142, formant: 0.88, wave: 'pulse', drive: 1.5, breath: 0.15, wobble: 0.015, shouts: {
    attack: [['e', 0, 0.14, 1.15, 1.15]], special: [['a', 0, 0.16, 1.2, 1.2], ['o', 0.2, 0.3, 1.55, 1.25]],
    hit: [['u', 0, 0.14, 1.2, 0.85]], ko: [['e', 0, 0.2, 1.3, 1.1], ['o', 0.22, 0.46, 1.1, 0.55]] } },
  // KIOSK VENDOR, short and round: a high "oi!".
  P6: { pitch: 275, formant: 1.18, wave: 'saw', drive: 0.7, breath: 0.2, wobble: 0.03, shouts: {
    attack: [['o', 0, 0.06, 1, 1.05], ['i', 0.06, 0.09, 1.1, 1.2]], special: [['o', 0, 0.12, 1, 1.1], ['i', 0.12, 0.28, 1.2, 1.5]],
    hit: [['ae', 0, 0.13, 1.3, 0.9]], ko: [['o', 0, 0.2, 1.2, 1.35], ['u', 0.2, 0.42, 1.3, 0.6]] } },
  // SAUNA REGULAR: a thin, rising yelp (voice unchanged by the costume swap).
  P7: { pitch: 250, formant: 1.12, wave: 'pulse', drive: 0.3, breath: 0.7, wobble: 0.02, shouts: {
    attack: [['i', 0, 0.1, 0.95, 1.3]], special: [['u', 0, 0.12, 0.9, 1.1], ['i', 0.12, 0.26, 1.1, 1.7]],
    hit: [['i', 0, 0.1, 1.35, 0.95]], ko: [['i', 0, 0.55, 1.5, 0.7]] } },
  // MOPED YOUTH, in a hurry: a nasal "hey" (voice unchanged by the costume swap).
  P8: { pitch: 188, formant: 0.98, wave: 'pulse', drive: 1.1, breath: 0.3, wobble: 0.025, shouts: {
    attack: [['e', 0, 0.09, 1.2, 1], ['i', 0.09, 0.05, 1, 0.95]], special: [['e', 0, 0.1, 1.1, 1.1], ['e', 0.14, 0.1, 1.2, 1.2], ['a', 0.28, 0.2, 1.45, 1.1]],
    hit: [['a', 0, 0.11, 1.2, 0.85]], ko: [['e', 0, 0.6, 1.3, 0.65]] } },
};

function syllable(voice: Voice, [vowel, start, duration, from, to]: Syllable, seed: number): readonly Layer[] {
  const [first, second] = VOWELS[vowel];
  const release = Math.min(0.09, duration * 0.4);
  const buzz = (frequency: number, q: number, gain: number): Layer => ({
    source: voice.wave, duty: 0.3, frequency: voice.pitch * from, endFrequency: voice.pitch * to,
    start, duration, gain, attack: 0.012, release, drive: voice.drive,
    vibrato: { rate: 7, depth: voice.wobble, delay: 0.04 },
    filter: { type: 'bandpass', frequency: frequency * voice.formant, q },
  });
  return [
    buzz(first, 3.5, 1),
    buzz(second, 6, 0.6),
    { source: 'noise', start, duration: duration * 0.6, gain: voice.breath, attack: 0.004, release, seed,
      filter: { type: 'bandpass', frequency: second * voice.formant, q: 2 } },
  ];
}

export const SHOUT_IDS: readonly ShoutId[] = LOOK_IDS.flatMap(look => SHOUT_KINDS.map(kind => `${look}-${kind}` as const));

export const SHOUT_SOUNDS = Object.fromEntries(LOOK_IDS.flatMap((look, voice) => SHOUT_KINDS.map(kind => [
  `${look}-${kind}`,
  { level: LEVELS[kind], layers: VOICES[look].shouts[kind].flatMap((part, i) => syllable(VOICES[look], part, 401 + voice * 8 + i)) },
]))) as unknown as Readonly<Record<ShoutId, CueSound>>;
