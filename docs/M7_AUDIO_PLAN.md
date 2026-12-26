# M7 audio: background music and combat effects

**Status:** Implemented at the placeholder level in PR #117 (`graphics/m7-audio-core`): procedural chiptune, twelve cues including the victory flourish, and the asset-agnostic cue interface. Real recorded samples and mixing remain deferred by the owner (`M7-AUDIO-MIX`).
**Owner request:** the game must have background music and proper effects for hits, kicks, jumps and the like.
**Scope:** presentation only. Audio must never feed the simulation, change timing or affect determinism.

## 1. Why procedural first

There is no recorded audio in the repository and no reliable way for agents to produce or license a
soundtrack. Two options:

| Option | Pros | Cons |
| --- | --- | --- |
| **A. Procedural audio in the browser (recommended)** | No binary assets, no licensing questions, no download cost, fits the 1990s chiptune aesthetic, deterministic code that can be unit-tested | Must be composed in code; "good sound" is a taste judgement only the owner can make |
| B. Recorded asset pack | Rich, easy to swap | Needs a licensed source or original recordings, adds bandwidth and asset pipeline work, and agents cannot audition it |

Recommendation: build the **engine and the interface** around procedural synthesis now, so the sounds
exist and can be tuned, and keep the cue interface asset-agnostic so recorded samples can replace
individual voices later without touching gameplay code.

## 2. Architecture

```
simulation events ──▶ presentation event bridge ──▶ AudioDirector ──▶ Web Audio graph
                            (read-only)                │
                                                       ├── music bus (gain, looped chiptune)
                                                       └── sfx bus (gain, one-shot voices)
```

- **`AudioDirector`** owns the `AudioContext`, two gain buses (music, sfx), master mute and volume,
  and a lookahead scheduler for music. It is created lazily and unlocked by the first user gesture,
  because browsers block audio before interaction. The game already requires a key press to join, so
  the unlock is natural and must not add a new blocking modal.
- **Synthesis** uses oscillators and noise with short envelopes: square/pulse for the lead, triangle
  for bass, filtered noise for percussion and impacts. Kick and punch need different pitch envelopes
  and noise ratios so they are distinguishable, not just louder.
- **Event bridge** maps existing simulation and presentation events to cues:
  `hit`, `kick`, `jump`, `land`, `ko`, `respawn`, `join`, `match-start`, `time-warning`,
  `match-end`, and UI confirm. The bridge is read-only and must not be able to change game state.
- **Music** is a looping chiptune arrangement scheduled ahead of time; tempo and key are constants in
  one module. Variants for lobby, fight and results are optional and belong to the mix task.
- **Controls**: master volume slider, music and effects balance, and a mute toggle. Persist the
  settings locally. No audio may start before the player's first gesture.

## 2b. Owner clarification, 2026-11-02

For now only **generic placeholder sounds** are required, together with the technology that plays them.
Real samples, sound design and mixing come later. Consequences:

- `M7-AUDIO-CORE` ships the engine, the unlock path, the buses, the complete cue list and simple
  placeholder voices; it must not chase polish.
- Placeholder cues are defined in one clearly named table so they can be replaced without touching
  callers.
- `M7-AUDIO-MIX` (real samples and balance) and `M7-AUDIO-ACCEPTANCE` (owner listening) stay in the
  backlog until the owner asks for them.

## 2c. M7-AUDIO-MIX, 2026-12-23: procedural mix

The task was assigned for implementation without per-step owner approval, so the simplest option that
needs no assets or new dependencies was chosen. Nothing here has been listened to.

- **Voices stay synthesized.** No recorded samples were added. Punch, kick, jump, landing and KO now
  differ in length, attack, decay, pitch movement and noise colour.
- **One loop, three levels.** The chiptune is the same in lobby, fight and results; its bus fades to
  1.0, 0.65 or 0.22 of the music level. No new arrangement was composed.
- **Levels** live in `src/game/presentation/audio/mixLevels.ts`. No new settings controls: mute and
  master volume are unchanged.
- **Online client:** it still reports only fight and results, so its lobby plays at the fight level.

## 2d. SOUND-N6, 2026-12-24: throws, guard, weight and results

Still synthesized only, no samples. Nothing here has been listened to by the owner.

- **New cues:** heavy hit (jumpkick, thrown item, standing throw), grab, body throw, body landing,
  knockdown (delayed 90 ms behind the blow), guard, block and a defeat phrase for a wave match that
  was not cleared. Punch, kick and racket keep their own sounds. A shared first place is still
  celebrated with the victory phrase.
- **Source:** guard, throws and falls are read from fighter state (`combatCues.ts`), so local play and
  online snapshots sound the same. The simulation and protocol are unchanged.
- **Mix:** movement is quietest and heavy hits and knockouts loudest. `CUE_LIMITS` in `mixLevels.ts`
  sets how often and how many times each cue may overlap; `VOICE_CAPS` drops movement sounds first
  when many play. The result phrase starts after the end horn.
- **Listening:** `npm run dev`, then `/sounds.html`. The page is not part of the production build.

## 2e. AUDIO-CANDIDATES, 2026-12-25: listening comparison

Owner feedback: the single-tone effects are too weak and the music is a short note cycle; it needs
a beat and a brisk melody. The game's sounds are **not** changed. A development page compares
punch, heavy hit, throw, knockout and music: (A) current, (B) CC0 files (`audio-lab/SOURCES.md`),
(C) new layered synthesis and three original songs (`src/dev/audioLab/`).

- **Listen:** `npm run dev`, then open `/audio-lab.html`. The page is not in the production build.
- **WAV files:** `node scripts/audio/exportCandidates.mjs` writes `artifacts/audio-candidates/`.
- **Levels:** options are matched by their loudest 50 ms. The box "A pelin todellisella tasolla"
  plays A as the game does: effect peaks about -30 to -41 dBFS and music about -45 dBFS at the
  default volume. Whatever is chosen, the mix levels should be raised with it.
- **Not listened to:** the agent that made the candidates cannot hear them; the owner decides.

## 2f. AUDIO-ADOPT, 2026-12-25: the chosen sounds are the game's sounds

The owner chose option C of the listening page. It supersedes the placeholder voices and the note loop of 2b-2d.

- **Effects:** every cue is a set of layers (`soundBank.ts`), rendered by `synthKit.ts` into a buffer. Punch,
  heavy hit, throw and knockout are the chosen candidates unchanged; the others follow the same recipe.
- **Music:** the three songs (`songs.ts`) as seamless loops. A new match picks a song other than the last
  match's and the one playing; the last match song is kept in `localStorage` (`turenkifight.music.v1`). The
  lobby plays one of them. Scene levels stay at 1.0, 0.65 and 0.22.
- **Rendering:** a web worker prepares the sounds after the first gesture (a song takes about 0.3 s). Without a
  worker the same code renders on the main thread. There are no audio files in the build.
- **Levels:** effects bus 0.8 and music bus 0.9; the default master volume (0.55) and the stored volume and
  mute are unchanged. A soft limiter ends the chain: transparent below -3 dBFS, never above -0.18 dBFS.
- **Measured** by rendering the real director offline (`tests/browser/audio-levels.spec.ts`), default volume:
  blows -8 to -14 dBFS peak, movement and lobby sounds -15 to -23 dBFS, music in a fight -27 dBFS RMS (peak
  about -16), in the lobby -23 dBFS RMS. Before: effects about -30 to -41 dBFS, music about -45 dBFS. At full
  volume with the loudest song and twelve effects at once the peak is -0.18 dBFS.
- **Hidden page:** when `document` is hidden the master level fades to zero and after 100 ms the audio context
  is suspended. Playing and queued effects are dropped, and cues raised while hidden are not queued. On return
  the context resumes, the loop continues from where it was (or the song of a match that began meanwhile
  starts), and mute and volume are as set. A page that is hidden at its first gesture starts no audio.
  Tests: `tests/audio-visibility.test.ts` and `tests/browser/audio.spec.ts` (the browser test simulates the
  visibility state; a real tab switch has not been tried).
- **Listening:** `npm run dev`, then `/sounds.html` (every cue and song).

## 2g. MUSIC-MORE, 2026-12-26: more songs

The owner liked the three songs of 2f and asked for more. This replaces the song choice described in 2f.

| Song | BPM | Key | Groove |
| --- | --- | --- | --- |
| Asemalaituri | 152 | A minor | straight rock |
| Mopokuja | 170 | E minor | broken beat |
| Torikahakka | 144 | C major | four on the floor |
| Hiidenjoen humppa | 162 | G major | humppa oom-pah |
| Sokeritehtaan yövuoro | 140 | D minor | half-time, 16th hats |
| Kalpalinnan rinne | 178 | D major | breakbeat |
| Meskun shuffle | 156 | E major | swung boogie (`swing` in the song) |
| Välituntiryntäys | 168 | F major | ska |
| Työväentalon tango | 146 | B minor | tango march |
| Pomon jyrä (boss) | 184 | F# minor | double kick |

- **Rotation:** each new match takes a random song of the nine that have not played in this round, never the one
  just heard. The round is kept in `localStorage` (`turenkifight.music.played.v1`), so a reload continues it.
  The lobby song on page load does not count as played.
- **Boss:** Pomon jyrä starts with the boss warning of the wave mode, stays through the results, and ends in the
  lobby or the next match. It is not part of the rotation. Local and online use the same rule.
- **Levels:** every song renders to the same whole-loop RMS (0.14) as the first three. The first three render
  sample for sample as before.
- **Memory:** songs are rendered when first needed instead of all after the first gesture.
- **Listening and culling:** `npm run dev`, then `/audio-lab.html` (songs C1-C10 with names, one at a time, with a
  stop button) or `/sounds.html` (Song buttons, through the game's own mix).
- **Not listened to:** the agent cannot hear the songs. Taste and balance by ear are the owner's to judge.

## 2h. AMBIENCE-VOICES, 2026-12-26: shouts, arena backgrounds and announcer calls

Presentation only; the simulation and the protocol are unchanged. Everything is synthesized at run time (CC0).

- **Shouts** (`shoutBank.ts`, `shouts.ts`): each of the eight costumes has its own attack, special, hit and knockout
  voice (a buzzing source through two vowel formants, no words). Every 4th attack and every 3rd hit of a fighter
  is heard, the first included, at most once per 2.5 s per fighter and 0.67 s for the whole crowd. Every special
  and knockout is heard. At most two shouts play at once, three with a knockout. Wave enemies are silent.
  The `VOX` button beside `MUTE` switches only the shouts off (`turenkifight.shouts.v1`).
- **Arena backgrounds** (`ambience.ts`): a 16 s seamless loop each for the station, the workers' hall, the shop,
  Mesku and the school yard. Whole-loop RMS 0.02 on its own bus, lobby 0.7, fight 1, results 0.5: over 9 dB
  under the music of a fight. Master volume, mute and the hidden page apply. Online it starts with the first
  match state; the form and the room lobby are silent.
- **Announcer:** a two-tone chime. It is heard when a countdown begins (new cue `call-start`) and opens the
  ten-second warning (also the boss warning) and the winner fanfare, which therefore start 0.3 s later. The
  server's first online match has no countdown, so it has only the starting gong.
- **Listening:** `npm run dev`, then `/sounds.html`: Announcer, Shouts per costume and Arena background.
- **Not listened to:** the agent cannot hear; taste and balance are the owner's to judge.

## 3. Acceptance criteria

1. Music starts after the first user gesture and loops without gaps or clicks; it stops or ducks when
   the match ends.
2. Punch, kick, jump, landing, KO, respawn, join and match start each have a distinct cue. A listener
   can tell kick from punch without seeing the screen.
3. Mute and volume changes take effect immediately, persist across reloads, and never throw when the
   audio context is unavailable.
4. Simulation output is byte-identical with audio enabled and disabled: the deterministic fingerprints
   (`7fddf007…`, `de544fcd…`, `5bb44bd6…`) do not change.
5. No console errors or warnings from audio in the browser suite; no unhandled promise rejections from
   `AudioContext.resume()`.
6. Audio works in both the local game and the online client, driven by the same event bridge.
7. Object URLs, buffers and nodes are released on scene shutdown; repeated matches do not leak nodes.

## 4. What agents can and cannot verify

Agents can verify wiring, scheduling, gain values, mute persistence, absence of errors, node cleanup
and that gameplay is unchanged. **Agents cannot judge whether it sounds good.** The owner must listen
and decide; the Tester report must say explicitly that audibility and taste were not evaluated.

## 5. Risks

- Autoplay policies differ between browsers; the unlock path must be tested in Chromium and described
  for the owner's browser.
- Procedural chiptune can sound cheap; the mix task exists to tune it, and the cue interface allows
  replacing voices with samples later.
- Loud, repeated effects become annoying; defaults should be conservative and the effects bus
  noticeably quieter than full scale.
- Headless CI has no audio device; tests must use a fake `AudioContext` for unit coverage and only
  assert browser-level state, never loudness.

## 6. Suggested work order

1. `M7-AUDIO-CORE` — engine, unlock, buses, mute/volume persistence, cue bridge, music loop, unit tests.
2. `M7-AUDIO-MIX` — distinguish punch/kick/jump/land/KO, lobby/fight/results music variants, balance.
3. `M7-AUDIO-ACCEPTANCE` — Tester wiring verification plus an owner listening checklist; owner decides.
