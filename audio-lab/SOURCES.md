# Audio candidate sources (AUDIO-CANDIDATES)

Development-only comparison material for `audio-lab.html`. Nothing in `audio-lab/` is part of the
production build or of the game's sounds; the owner chose option C, so no third-party file is used. Every third-party file below was published on
OpenGameArt under **CC0 1.0** (https://creativecommons.org/publicdomain/zero/1.0/), checked on
the source page on 2026-12-25. CC0 asks for no attribution; authors are listed anyway.

| File in `samples/` | Original file | Pack and source page | Author |
| --- | --- | --- | --- |
| `punch-b1.ogg` | `qubodupPunch02.flac` | [Punch](https://opengameart.org/content/punch) | Iwan "qubodup" Gabovitch |
| `punch-b2.ogg` | `hits/hit28.mp3.flac` | [37 hits/punches](https://opengameart.org/content/37-hitspunches) | Independent.nu (submitted by qubodup) |
| `heavy-b1.ogg` | `hits/hit35.mp3.flac` | 37 hits/punches | Independent.nu |
| `heavy-b2.ogg` | `hits/hit37.mp3.flac` | 37 hits/punches | Independent.nu |
| `ko-b1.ogg` | `hits/hit36.mp3.flac` | 37 hits/punches | Independent.nu |
| `throw-b1.ogg` | `swishes/swish-7.wav` | [Swishes Sound Pack](https://opengameart.org/content/swishes-sound-pack) | artisticdude |
| `throw-b2.ogg` | `swishes/swish-9.wav` | Swishes Sound Pack | artisticdude |
| `punch-b3.ogg` | `sfx_wpn_punch1.wav` | [512 Sound Effects (8-bit style)](https://opengameart.org/content/512-sound-effects-8-bit-style) | Juhani Junkala (SubspaceAudio) |
| `heavy-b3.ogg` | `sfx_wpn_punch4.wav` | 512 Sound Effects | Juhani Junkala |
| `throw-b3.ogg` | `sfx_sounds_falling1.wav` | 512 Sound Effects | Juhani Junkala |
| `ko-b2.ogg` | `sfx_deathscream_human5.wav` | 512 Sound Effects | Juhani Junkala |
| `ko-b3.ogg` | `sfx_exp_short_hard15.wav` | 512 Sound Effects | Juhani Junkala |
| `music-cc0-level1.ogg` | `[Retro Game Music Pack] Level 1.wav` | [5 Chiptunes (Action)](https://opengameart.org/content/5-chiptunes-action) | Juhani Junkala (SubspaceAudio) |

Processing with ffmpeg: effects had leading silence removed, were lowered 3 dB, folded to mono
44.1 kHz and encoded as Ogg Vorbis (q5); the music was folded to mono and encoded at q3.

The option C effects (`src/game/presentation/audio/soundBank.ts`) and the songs Asemalaituri, Mopokuja and
Torikahakka (`src/game/presentation/audio/songs.ts`) are original work made for this project, with no
samples and no borrowed melodies, dedicated under CC0 1.0 (see `LICENSE-ASSETS`). The same holds for the
songs added in MUSIC-MORE: Hiidenjoen humppa, Sokeritehtaan yövuoro, Kalpalinnan rinne, Meskun shuffle,
Välituntiryntäys, Työväentalon tango and Pomon jyrä.
