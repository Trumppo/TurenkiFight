/**
 * The game's songs, original loops made for this project: drums, bass, lead melody and a chord part, each
 * with an eight-bar A section and an eight-bar B section. No borrowed melodies. Nine of them rotate between
 * matches; the last one belongs to the boss fight.
 *
 * A bar is sixteen 16th-note steps. Melody: a note name starts a note, `-` holds it,
 * `.` is a rest. Drums: `x` is a hit.
 */
import { SAMPLE_RATE, mixInto, peakOf, renderLayers, type Layer } from './synthKit';

export type Bar = {
  /** Chord name: root, then `m` for minor. */
  readonly chord: string;
  readonly melody: string;
};

export const SONG_IDS = [
  'asemalaituri', 'mopokuja', 'torikahakka', 'hiidenjoki', 'yovuoro', 'kalpalinna', 'mesku', 'valitunti',
  'tyovaentalo', 'pomo',
] as const;
export type SongId = typeof SONG_IDS[number];
export const BOSS_SONG_ID: SongId = 'pomo';
export const ROTATION_SONG_IDS: readonly SongId[] = SONG_IDS.filter(id => id !== BOSS_SONG_ID);

export type Song = {
  readonly id: SongId;
  readonly title: string;
  readonly description: string;
  readonly tempoBpm: number;
  /** How late the off-beat eighths come, 0 (straight) to 1. About 0.65 is a triplet shuffle. */
  readonly swing?: number;
  readonly drums: { readonly kick: string; readonly snare: string; readonly hat: string; readonly fill: string };
  /** Sixteen steps of semitones above the chord root, `.` for a rest. */
  readonly bass: string;
  /** How the chord part plays in each section. */
  readonly comp: { readonly a: string; readonly b: string };
  readonly a: readonly Bar[];
  readonly b: readonly Bar[];
};

const bar = (chord: string, melody: string): Bar => ({ chord, melody });

const station1 = 'A4 - E5 - . D5 C5 - D5 - E5 - . C5 A4 -';
const alley1 = 'E5 . E5 . G5 - . E5 B5 - - . A5 . G5 .';
const market1 = 'G5 - E5 G5 . . C6 - B5 - C6 - G5 - . .';

export const SONGS: readonly Song[] = [
  {
    id: 'asemalaituri',
    title: 'Asemalaituri',
    description: '152 BPM, a-molli: suora rokkikomppi, juokseva oktaavibasso, B-osa nousee korkealle',
    tempoBpm: 152,
    drums: { kick: 'x.....x.x.....x.', snare: '....x.......x...', hat: 'x.x.x.x.x.x.x.x.', fill: '....x...x.x.xxxx' },
    bass: '0 . 0 . 12 . 0 . 0 . 12 . 0 . 7 .',
    comp: { a: '....x.......x...', b: 'x.x.x.x.x.x.x.x.' },
    a: [
      bar('Am', station1),
      bar('F', 'F4 - C5 - . A4 C5 - F5 - E5 - D5 - C5 -'),
      bar('C', 'E5 - - G5 - - E5 - C5 - D5 - E5 - G4 -'),
      bar('G', 'D5 - - - B4 - G4 - . . B4 - C5 - D5 -'),
      bar('Am', station1),
      bar('F', 'F5 - E5 - . C5 A4 - C5 - F5 - A5 - G5 -'),
      bar('G', 'G5 - - D5 - - B4 - D5 - G5 - F5 - D5 -'),
      bar('Am', 'E5 - C5 - A4 - - - . . E4 - G4 - B4 -'),
    ],
    b: [
      bar('F', 'A5 - - - F5 - A5 - . A5 G5 - F5 - . .'),
      bar('G', 'B5 - - - G5 - B5 - . B5 A5 - G5 - . .'),
      bar('Em', 'G5 - E5 - B4 - E5 - G5 - E5 - B5 - - -'),
      bar('Am', 'A5 - - - E5 - C5 - A4 - C5 - E5 - . .'),
      bar('F', 'C5 F5 A5 - C5 F5 A5 - C6 - A5 - F5 - A5 -'),
      bar('G', 'D5 G5 B5 - D5 G5 B5 - D6 - B5 - G5 - B5 -'),
      bar('E', 'B5 - - - G#5 - E5 - . . G#5 - B5 - . .'),
      bar('E', 'C6 - B5 - A5 - G#5 - E5 - . . E5 - G#5 -'),
    ],
  },
  {
    id: 'mopokuja',
    title: 'Mopokuja',
    description: '170 BPM, e-molli: nopea rikottu biitti, synkopoitu basso, hermostunein ja kovin',
    tempoBpm: 170,
    drums: { kick: 'x.x.......xx....', snare: '....x..x.x..x...', hat: 'x.x.x.x.x.x.x.x.', fill: '....x..xx.xxxxxx' },
    bass: '0 . . 0 . . 12 . 0 . 10 . 12 . 7 .',
    comp: { a: '..x...x...x...x.', b: 'x..x..x.x..x..x.' },
    a: [
      bar('Em', alley1),
      bar('C', 'E5 - . G5 - . C5 - E5 . G5 . E5 - - .'),
      bar('D', 'F#5 . F#5 . A5 - . F#5 D6 - - . C#6 . A5 .'),
      bar('Em', 'B5 - - - . . G5 A5 B5 - G5 - E5 - . .'),
      bar('Em', alley1),
      bar('C', 'C6 - . B5 - . G5 - E5 . G5 . C6 - - .'),
      bar('D', 'D6 - C#6 - A5 - F#5 - A5 - D5 - F#5 - A5 -'),
      bar('B', 'B5 - - - - - F#5 - D#5 - F#5 - B5 - . .'),
    ],
    b: [
      bar('G', 'D5 - G5 - B5 - - - A5 - B5 - D6 - B5 -'),
      bar('D', 'A5 - - - F#5 - D5 - . . D5 E5 F#5 - A5 -'),
      bar('Am', 'C6 - - B5 - - A5 - E5 - A5 - C6 - E6 -'),
      bar('Em', 'D6 - B5 - - - . . G5 - A5 - B5 - . .'),
      bar('C', 'E6 . E6 . D6 . C6 . G5 - - - C6 - - -'),
      bar('D', 'D6 . D6 . C6 . A5 . F#5 - - - A5 - - -'),
      bar('B', 'D#6 - - - B5 - F#5 - B5 - - - D#6 - - -'),
      bar('B', 'F#6 - D#6 - B5 - A5 - F#5 - D#5 - B4 - . .'),
    ],
  },
  {
    id: 'torikahakka',
    title: 'Torikahakka',
    description: '144 BPM, C-duuri: neljän neljäsosan diskopotku, hyppivä oktaavibasso, iloisin',
    tempoBpm: 144,
    drums: { kick: 'x...x...x...x...', snare: '....x.......x...', hat: '..x...x...x...x.', fill: 'x...x...x.x.xxxx' },
    bass: '0 . 12 . 0 . 12 . 0 . 12 . 0 . 12 .',
    comp: { a: '......x.......x.', b: '..x...x...x...x.' },
    a: [
      bar('C', market1),
      bar('Am', 'A5 - E5 A5 . . C6 - B5 - A5 - E5 - . .'),
      bar('F', 'F5 - A5 - C6 - A5 - . F5 A5 - C6 - D6 -'),
      bar('G', 'D6 - B5 - G5 - - - . . G5 - A5 - B5 -'),
      bar('C', market1),
      bar('Am', 'A5 - C6 - E6 - C6 - . A5 C6 - E6 - - -'),
      bar('Dm', 'F6 - D6 - A5 - D6 - F6 - E6 - D6 - A5 -'),
      bar('G', 'G5 - A5 - B5 - C6 - D6 - - - . . . .'),
    ],
    b: [
      bar('F', 'C6 - - - - - A5 - C6 - - - F6 - - -'),
      bar('G', 'D6 - - - - - B5 - D6 - - - G6 - - -'),
      bar('Em', 'E6 . D6 . B5 . G5 . E6 . D6 . B5 - - .'),
      bar('Am', 'C6 . B5 . A5 . E5 . C6 . B5 . A5 - - .'),
      bar('Dm', 'D5 F5 A5 D6 . . A5 - F5 A5 D6 F6 . . D6 -'),
      bar('G', 'G5 B5 D6 G6 . . D6 - B5 D6 F6 G6 . . F6 -'),
      bar('C', 'E6 - - - C6 - G5 - E5 - G5 - C6 - . .'),
      bar('G', 'D6 - . D6 . . B5 - D6 - . . G5 - B5 -'),
    ],
  },
  {
    id: 'hiidenjoki',
    title: 'Hiidenjoen humppa',
    description: '162 BPM, G-duuri: humpan um-pah, basso kvinttiä vuorotellen, haitarimainen keinuva melodia',
    tempoBpm: 162,
    drums: { kick: 'x.......x.......', snare: '....x.......x...', hat: '..xx..x...xx..x.', fill: '....x.......x.xx' },
    bass: '0 . . . 7 . . . 0 . . . 7 . . .',
    comp: { a: '..x...x...x...x.', b: '..x...xx..x...xx' },
    a: [
      bar('G', 'D5 . D5 E5 D5 - B4 - G4 - B4 - D5 - . .'),
      bar('G', 'G5 - F#5 G5 E5 - D5 - B4 - D5 - G5 - . .'),
      bar('D', 'A5 . A5 B5 A5 - F#5 - D5 - F#5 - A5 - . .'),
      bar('D', 'C6 - B5 A5 B5 - A5 - F#5 - E5 - D5 - . .'),
      bar('D', 'D5 . D5 E5 F#5 - A5 - D6 - A5 - F#5 - . .'),
      bar('A', 'E5 - F#5 - G5 - F#5 - E5 - C#5 - A4 - . .'),
      bar('G', 'B4 - D5 - G5 - B5 - A5 - G5 - E5 - D5 -'),
      bar('G', 'G5 - - - D5 - B4 - G5 - - . . . . .'),
    ],
    b: [
      bar('C', 'E5 - G5 - C6 - - - B5 - C6 - G5 - . .'),
      bar('C', 'E6 - D6 - C6 - G5 - A5 - G5 - E5 - . .'),
      bar('G', 'D5 - G5 - B5 - - - A5 - B5 - G5 - . .'),
      bar('G', 'D6 - B5 - G5 - D5 - E5 - D5 - B4 - . .'),
      bar('C', 'C6 . C6 . B5 - C6 - E6 - C6 - G5 - . .'),
      bar('G', 'B5 . B5 . A5 - B5 - D6 - B5 - G5 - . .'),
      bar('D', 'A5 - F#5 - D5 - A5 - C6 - B5 - A5 - F#5 -'),
      bar('G', 'G5 - B5 - D6 - - - G6 - - . . . . .'),
    ],
  },
  {
    id: 'yovuoro',
    title: 'Sokeritehtaan yövuoro',
    description: '140 BPM, d-molli: puolitahtinen konekomppi, 16-osien pelti, synkkä ja jyräävä',
    tempoBpm: 140,
    drums: { kick: 'x.....x...x.....', snare: '........x.......', hat: 'xxxxxxxxxxxxxxxx', fill: '........x.xxx.xx' },
    bass: '0 . . 0 . . 0 . 12 . 0 . . 7 . .',
    comp: { a: 'x.x..x..x.x..x..', b: '...x...x...x...x' },
    a: [
      bar('Dm', 'D5 . A4 . D5 . F5 - E5 . D5 . A4 - . .'),
      bar('Dm', 'D5 . A4 . D5 . F5 - G5 . F5 . E5 - . .'),
      bar('A#', 'D5 . F5 . A#5 - - - A5 . F5 . D5 - . .'),
      bar('C', 'E5 . G5 . C6 - - - A#5 . G5 . E5 - . .'),
      bar('Dm', 'D5 . A4 . D5 . F5 - A5 . F5 . D5 - . .'),
      bar('Dm', 'A5 . A5 . G5 . F5 - E5 . F5 . D5 - . .'),
      bar('Gm', 'G5 - A#5 - D6 - - - C6 . A#5 . G5 - . .'),
      bar('A', 'E5 - - - C#5 - - - A4 - C#5 - E5 - G5 -'),
    ],
    b: [
      bar('Gm', 'A#5 - - - - - D6 - - - A#5 - G5 - - -'),
      bar('Dm', 'A5 - - - - - F5 - - - A5 - D6 - - -'),
      bar('A#', 'F6 - - - D6 - A#5 - - - D6 - F6 - - -'),
      bar('A', 'E6 - - - - - C#6 - - - A5 - E5 - . .'),
      bar('Gm', 'D6 . D6 . . A#5 . G5 D6 . D6 . . A#5 . G5'),
      bar('Dm', 'F6 . F6 . . D6 . A5 F6 . F6 . . D6 . A5'),
      bar('A', 'E6 - C#6 - A5 - E5 - G5 - A5 - C#6 - E6 -'),
      bar('A', 'A5 - - - - - - - . . C#5 - E5 - A5 -'),
    ],
  },
  {
    id: 'kalpalinna',
    title: 'Kalpalinnan rinne',
    description: '178 BPM, D-duuri: kiitävä breakbeat, pitkät liitävät sävelet ja alamäkijuoksutukset',
    tempoBpm: 178,
    drums: { kick: 'x.........x.....', snare: '....x.......x...', hat: 'x.x.x.x.x.x.xxx.', fill: '....x..x..x.xxxx' },
    bass: '0 . . . . . 0 . 12 . 0 . . . 7 .',
    comp: { a: 'x.....x.....x...', b: 'x.x.x.x.x.x.x.x.' },
    a: [
      bar('D', 'F#5 - - - A5 - - - D6 - - - C#6 - A5 -'),
      bar('A', 'E5 - - - A5 - - - C#6 - - - B5 - A5 -'),
      bar('Bm', 'F#5 - - - B5 - - - D6 - - - C#6 - B5 -'),
      bar('G', 'D6 - C#6 - B5 - A5 - G5 - - - . . . .'),
      bar('D', 'F#5 - - - A5 - - - D6 - - - E6 - F#6 -'),
      bar('A', 'E6 - - - C#6 - - - A5 - - - E5 - A5 -'),
      bar('G', 'B5 - - - D6 - - - G6 - - - D6 - B5 -'),
      bar('A', 'A5 - B5 - C#6 - D6 - E6 - - - - - . .'),
    ],
    b: [
      bar('G', 'G5 B5 D6 - B5 - G5 - A5 - B5 - D6 - . .'),
      bar('D', 'F#5 A5 D6 - A5 - F#5 - G5 - F#5 - D5 - . .'),
      bar('Em', 'E5 G5 B5 - G5 - E5 - F#5 - G5 - B5 - . .'),
      bar('A', 'E5 A5 C#6 - A5 - E5 - B5 - C#6 - E6 - . .'),
      bar('G', 'D6 C#6 B5 A5 G5 - - - B5 A5 G5 F#5 G5 - . .'),
      bar('D', 'A5 G5 F#5 E5 D5 - - - F#5 G5 A5 B5 A5 - . .'),
      bar('A', 'C#6 B5 A5 G5 A5 - - - C#6 - E6 - A6 - - -'),
      bar('A', 'A5 - - - E5 - - - A4 - C#5 - E5 - A5 -'),
    ],
  },
  {
    id: 'mesku',
    title: 'Meskun shuffle',
    description: '156 BPM, E-duuri: keinuva shuffle, kävelevä boogiebasso ja bluesin siniset sävelet',
    tempoBpm: 156,
    swing: 0.65,
    drums: { kick: 'x.......x.x.....', snare: '....x.......x...', hat: 'x.x.x.x.x.x.x.x.', fill: '....x...x.x.x.xx' },
    bass: '0 . 0 . 4 . 4 . 7 . 7 . 9 . 7 .',
    comp: { a: '..x.......x.....', b: 'x...x...x...x...' },
    a: [
      bar('E', 'B4 - E5 - G#5 - B5 - C#6 - B5 - G#5 - . .'),
      bar('E', 'D6 - C#6 - B5 - G#5 - E5 - . . G5 G#5 - .'),
      bar('E', 'B4 - E5 - G#5 - B5 - D6 - C#6 - B5 - . .'),
      bar('E', 'E6 - - - D6 - B5 - . . G#5 - B5 - . .'),
      bar('A', 'A5 . . . C#6 - E6 - F#6 - E6 - C#6 - . .'),
      bar('A', 'G6 - F#6 - E6 - C#6 - A5 - . . C#6 - A5 -'),
      bar('E', 'G#5 - B5 - E6 - - - D6 - C#6 - B5 - . .'),
      bar('E', 'G5 G#5 - . E5 - B4 - E5 - - - . . . .'),
    ],
    b: [
      bar('B', 'F#5 . B5 . D#6 - - - . . C#6 - B5 - . .'),
      bar('A', 'E5 . A5 . C#6 - - - . . B5 - A5 - . .'),
      bar('E', 'G#5 - . G#5 B5 - . G#5 E5 - . B4 E5 - . .'),
      bar('E', 'B5 - . B5 D6 - . B5 G#5 - . E5 B5 - . .'),
      bar('B', 'D#6 - - - B5 - F#5 - A5 - B5 - D#6 - F#6 -'),
      bar('A', 'E6 - - - C#6 - A5 - G5 - A5 - C#6 - E6 -'),
      bar('B', 'F#6 . D#6 . B5 . A5 . F#6 . D#6 . B5 . A5 .'),
      bar('B', 'B5 - - - - - - - . . F#5 - A5 - B5 -'),
    ],
  },
  {
    id: 'valitunti',
    title: 'Välituntiryntäys',
    description: '168 BPM, F-duuri: ska, soinnut takapotkulla, kävelevä basso ja torvimaiset pätkät',
    tempoBpm: 168,
    drums: { kick: 'x.....x.x.......', snare: '....x.......x..x', hat: 'x.xxx.xxx.xxx.xx', fill: 'x.x.x.x.xxxxxxxx' },
    bass: '0 . . . 7 . 5 . 12 . . . 7 . 5 .',
    comp: { a: '..x...x...x...x.', b: '..xx..xx..xx..xx' },
    a: [
      bar('F', 'F5 . . A5 . . C6 - A5 . F5 . . . . .'),
      bar('F', 'F5 . . A5 . . C6 - D6 . C6 . A5 - . .'),
      bar('A#', 'F5 . . A#5 . . D6 - C6 . A#5 . F5 - . .'),
      bar('C', 'E5 . . G5 . . C6 - A#5 . G5 . E5 - . .'),
      bar('F', 'F5 . . A5 . . C6 - F6 . C6 . A5 . . .'),
      bar('Dm', 'D5 . . F5 . . A5 - D6 . C6 . A5 - . .'),
      bar('A#', 'A#5 . D6 . F6 - - - D6 . A#5 . F5 - . .'),
      bar('C', 'G5 . C6 . E6 - - - . . C5 E5 G5 - A#5 -'),
    ],
    b: [
      bar('Dm', 'A5 - - - D6 - - - F6 - E6 - D6 - . .'),
      bar('A#', 'F6 - - - D6 - - - A#5 - C6 - D6 - . .'),
      bar('F', 'C6 - - - A5 - - - F5 - G5 - A5 - . .'),
      bar('C', 'G5 - - - E5 - - - C5 - E5 - G5 - . .'),
      bar('Dm', 'D6 . D6 . D6 . C6 . A5 . . . F5 . A5 .'),
      bar('A#', 'D6 . D6 . D6 . C6 . A#5 . . . F5 . A#5 .'),
      bar('C', 'E6 . E6 . E6 . D6 . C6 . . . G5 . C6 .'),
      bar('C', 'E6 - D6 - C6 - A#5 - G5 - E5 - C5 - . .'),
    ],
  },
  {
    id: 'tyovaentalo',
    title: 'Työväentalon tango',
    description: '146 BPM, h-molli: tangon napakka marssikomppi, synkopoitu virveli, dramaattinen melodia',
    tempoBpm: 146,
    drums: { kick: 'x...x...x...x...', snare: '......x.......xx', hat: 'x...x...x...x.x.', fill: 'x...x...x.xxxxxx' },
    bass: '0 . . . 0 . . . 0 . . . 7 . 12 .',
    comp: { a: 'x...x...x...x.x.', b: 'x..x..x.x...x...' },
    a: [
      bar('Bm', 'F#5 - - - - - D5 F#5 B5 - - - . . A#5 B5'),
      bar('Bm', 'D6 - C#6 - B5 - F#5 - D5 - - - . . . .'),
      bar('F#', 'C#5 - - - - - E5 F#5 A#5 - - - . . G5 A#5'),
      bar('F#', 'C#6 - - - A#5 - F#5 - E5 - F#5 - . . . .'),
      bar('F#', 'F#5 - A#5 - C#6 - E6 - D6 - C#6 - A#5 - . .'),
      bar('F#', 'E6 - - D6 C#6 - - A#5 F#5 - - - . . A#5 -'),
      bar('Bm', 'B5 - - - F#6 - - - E6 - D6 - C#6 - B5 -'),
      bar('Bm', 'B5 - F#5 - D5 - C#5 - B4 - . . B5 . . .'),
    ],
    b: [
      bar('Em', 'G5 - - - B5 - E6 - D6 - E6 - B5 - . .'),
      bar('Bm', 'F#5 - - - B5 - D6 - C#6 - D6 - B5 - . .'),
      bar('F#', 'A#5 - - B5 C#6 - - E6 D6 - C#6 - A#5 - . .'),
      bar('Bm', 'B5 - - - - - - - . . D5 - F#5 - B5 -'),
      bar('Em', 'E6 - - F#6 G6 - - F#6 E6 - D6 - B5 - . .'),
      bar('Bm', 'D6 - - E6 F#6 - - E6 D6 - C#6 - B5 - . .'),
      bar('F#', 'C#6 . C#6 . C#6 - A#5 - F#5 - A#5 - C#6 - E6 -'),
      bar('F#', 'F#6 - - - E6 - C#6 - A#5 - F#5 - . . . .'),
    ],
  },
  // The boss fight's song; it is not part of the rotation between matches.
  {
    id: 'pomo',
    title: 'Pomon jyrä',
    description: '184 BPM, fis-molli: pomotaistelu, tuplabasari, jyskyttävä 16-osabasso, uhkaava riffi',
    tempoBpm: 184,
    drums: { kick: 'x.x...x.x.x...xx', snare: '....x.......x...', hat: 'xxxxxxxxxxxxxxxx', fill: 'x.x.xxxxxxxxxxxx' },
    bass: '0 0 12 0 0 12 0 0 12 0 0 12 0 0 7 0',
    comp: { a: 'x..x..x...x.x...', b: 'x.x.x.x.x.x.x.x.' },
    a: [
      bar('F#m', 'F#5 F#5 . F#5 G5 - F#5 - . . C#5 - F#5 - . .'),
      bar('F#m', 'F#5 F#5 . F#5 A5 - G5 - F#5 - E5 - C#5 - . .'),
      bar('G', 'G5 G5 . G5 B5 - A5 - G5 - D5 - G5 - B5 -'),
      bar('F#m', 'A5 - G5 - F#5 - - - . . C#5 E5 F#5 - . .'),
      bar('F#m', 'F#5 F#5 . F#5 G5 - F#5 - . . C#6 - F#5 - . .'),
      bar('F#m', 'C#6 C#6 . C#6 D6 - C#6 - A5 - F#5 - C#5 - . .'),
      bar('D', 'D6 - - - A5 - F#5 - D6 - - - C#6 - D6 -'),
      bar('C#', 'C#6 - - - G#5 - F5 - G#5 - C#6 - F6 - . .'),
    ],
    b: [
      bar('Bm', 'B5 - D6 - F#6 - - - E6 - D6 - B5 - . .'),
      bar('G', 'B5 - D6 - G6 - - - F#6 - D6 - B5 - . .'),
      bar('F#m', 'A5 - C#6 - F#6 - - - G6 - F#6 - C#6 - . .'),
      bar('C#', 'F6 - - - C#6 - - - G#5 - - - F5 - G#5 -'),
      bar('Bm', 'F#6 . F#6 . D6 . B5 . F#6 . F#6 . D6 . B5 .'),
      bar('G', 'G6 . G6 . D6 . B5 . G6 . G6 . D6 . B5 .'),
      bar('C#', 'G#5 - C#6 - F6 - C#6 - G#6 - F6 - C#6 - G#5 -'),
      bar('C#', 'C#6 . C#6 . C#6 . . . C#5 F5 G#5 C#6 F6 - G#6 -'),
    ],
  },
];

const PITCH_CLASS: Readonly<Record<string, number>> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

export function midiOf(name: string): number {
  const match = /^([A-G])(#?)(\d)$/.exec(name);
  if (!match) throw new Error(`Bad note: ${name}`);
  return PITCH_CLASS[match[1]] + (match[2] ? 1 : 0) + (Number(match[3]) + 1) * 12;
}

const frequencyOf = (midi: number): number => 440 * 2 ** ((midi - 69) / 12);

export type Note = { readonly step: number; readonly length: number; readonly midi: number };

export function parseMelody(melody: string): Note[] {
  const tokens = melody.trim().split(/\s+/);
  if (tokens.length !== 16) throw new Error(`A bar needs 16 steps, got ${tokens.length}: ${melody}`);
  const notes: Note[] = [];
  let open: { step: number; length: number; midi: number } | null = null;
  tokens.forEach((token, step) => {
    if (token === '-') { if (open) open.length++; return; }
    if (open) notes.push(open);
    open = token === '.' ? null : { step, length: 1, midi: midiOf(token) };
  });
  if (open) notes.push(open);
  return notes;
}

/** Root and the two other chord tones, in the bass octave (MIDI 36..47). */
function chordTones(chord: string): { root: number; tones: readonly number[] } {
  const minor = chord.endsWith('m');
  const root = 36 + PITCH_CLASS[chord[0]] + (chord[1] === '#' ? 1 : 0);
  return { root, tones: [0, minor ? 3 : 4, 7].map(interval => root + interval) };
}

const KICK: readonly Layer[] = [
  { source: 'sine', frequency: 165, endFrequency: 46, glide: 0.07, duration: 0.2, gain: 1, decay: 0.07, drive: 1 },
  { source: 'noise', duration: 0.008, gain: 0.35, filter: { type: 'highpass', frequency: 3000 } },
];
const SNARE: readonly Layer[] = [
  { source: 'noise', duration: 0.17, gain: 0.8, decay: 0.045, seed: 3, filter: { type: 'bandpass', frequency: 2100, q: 0.7 } },
  { source: 'triangle', frequency: 230, endFrequency: 170, duration: 0.09, gain: 0.5, decay: 0.03 },
];
const HAT: readonly Layer[] = [
  { source: 'noise', duration: 0.045, gain: 0.5, decay: 0.012, seed: 5, filter: { type: 'highpass', frequency: 7500 } },
];
const CRASH: readonly Layer[] = [
  { source: 'noise', duration: 0.9, gain: 0.45, decay: 0.25, seed: 9, release: 0.1, filter: { type: 'highpass', frequency: 4500 } },
];

export function stepSeconds(song: Song): number { return 60 / song.tempoBpm / 4; }

export function songSeconds(song: Song): number { return (song.a.length + song.b.length) * 16 * stepSeconds(song); }

/** When a 16th step sounds. Swing delays the middle of each beat and stretches the steps around it. */
export function stepTime(song: Song, index: number): number {
  const inBeat = index % 4;
  const late = (song.swing ?? 0) * (inBeat <= 2 ? inBeat : 4 - inBeat) / 2;
  return (index + late) * stepSeconds(song);
}

/** Renders one loop. Tails wrap to the start, so the buffer repeats without a seam. */
export function renderSong(song: Song): Float32Array {
  const bars = [...song.a, ...song.b];
  const step = stepSeconds(song);
  const out = new Float32Array(Math.round(songSeconds(song) * SAMPLE_RATE));
  const at = (index: number): number => Math.round(stepTime(song, index) * SAMPLE_RATE);
  const drums = { kick: renderLayers(KICK), snare: renderLayers(SNARE), hat: renderLayers(HAT), crash: renderLayers(CRASH) };
  const hits = (pattern: string, barStart: number, samples: Float32Array, gain: number): void => {
    for (let i = 0; i < 16; i++) if (pattern[i] === 'x') mixInto(out, samples, at(barStart + i), gain * (i % 4 === 0 ? 1 : 0.85), true);
  };

  bars.forEach((current, barIndex) => {
    const barStart = barIndex * 16;
    const inB = barIndex >= song.a.length;
    const sectionStart = barIndex === 0 || barIndex === song.a.length;
    const lastOfSection = barIndex === song.a.length - 1 || barIndex === bars.length - 1;
    if (sectionStart) mixInto(out, drums.crash, at(barStart), 0.5, true);
    hits(song.drums.kick, barStart, drums.kick, 0.75);
    hits(lastOfSection ? song.drums.fill : song.drums.snare, barStart, drums.snare, 0.5);
    hits(song.drums.hat, barStart, drums.hat, inB ? 0.36 : 0.28);

    const { root, tones } = chordTones(current.chord);
    song.bass.trim().split(/\s+/).forEach((token, i) => {
      if (token === '.') return;
      const frequency = frequencyOf(root + Number(token));
      mixInto(out, renderLayers([
        { source: 'triangle', frequency, duration: step * 1.8, gain: 0.5, decay: 0.2, sustain: 0.6, release: 0.02 },
        { source: 'pulse', duty: 0.5, frequency, duration: step * 1.6, gain: 0.14, decay: 0.08, sustain: 0.3, release: 0.02, filter: { type: 'lowpass', frequency: 700 } },
      ]), at(barStart + i), 1, true);
    });

    // Chord part: a very fast arpeggio, the chiptune way of sounding a whole chord.
    const comp = inB ? song.comp.b : song.comp.a;
    for (let i = 0; i < 16; i++) {
      if (comp[i] !== 'x') continue;
      const slice = step / 3;
      mixInto(out, renderLayers(tones.map((tone, n) => ({
        source: 'pulse' as const, duty: 0.125, frequency: frequencyOf(tone + 24), start: n * slice, duration: slice * 1.5, gain: 0.11, release: 0.012,
      }))), at(barStart + i), 1, true);
    }

    for (const note of parseMelody(current.melody)) {
      const samples = renderLayers([{
        source: 'pulse', duty: inB ? 0.5 : 0.25, frequency: frequencyOf(note.midi), duration: note.length * step * 0.94,
        gain: inB ? 0.21 : 0.25, attack: 0.004, release: 0.025, decay: 0.25, sustain: 0.7,
        vibrato: { rate: 6, depth: 0.008, delay: 0.18 },
      }]);
      mixInto(out, samples, at(barStart + note.step), 1, true);
      // Echo three steps later.
      mixInto(out, samples, at(barStart + note.step + 3), 0.22, true);
    }
  });

  // Gentle bus saturation glues the parts and keeps the peaks under control.
  const drive = 1.25 / Math.max(1, peakOf(out));
  for (let i = 0; i < out.length; i++) out[i] = Math.tanh(out[i] * drive);
  return out;
}
