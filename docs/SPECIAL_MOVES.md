# Special moves

Owner decision 2026-12-26 ("Tehdään"), recorded in [GAME_DESIGN_DECISIONS.md](GAME_DESIGN_DECISIONS.md). Each costume brings one special move. Data: `src/game/simulation/specials.ts`.

## Control

Kick and jump together. No new button: G + Space, J + K, or B + A on a gamepad. The second button may follow the first within 4 ticks, like the throw and guard chords; a kick still winding up or a jump just started is taken back. Punch with jump stays a guard and punch with kick stays a throw, and both go first.

## Rules

- The move recharges for **480 ticks (8 s)** from the moment it starts, hit or miss. It is ready when a match begins, keeps recharging through a knockout and pauses during hit stop.
- While performing it the fighter is rooted: input neither walks nor turns. A move that travels or leaps carries the fighter by itself.
- Any hit cancels it, and the charge stays spent.
- A guard stops it. It does not hit downed or protected fighters or teammates. The wave boss takes the damage but is neither floored nor dazed.
- A move that reaches behind pushes targets away from its fighter.
- The fighter type's damage and reach bonuses do not apply; the values below are the whole hit.
- Wave enemies have no special move.

## Moves

Times are ticks (60 per second), distances logical px. "Reach" is ahead / behind the fighter.

| Costume | Move | Wind-up / active / recovery | Damage | Reach | Depth | Push | Knockdown | Extra |
|---|---|---|---|---|---|---|---|---|
| P1 RED COAT | Takinpyörähdys (`spin`) | 8 / 8 / 18 | 12 | 40 / 40 | 20 | 14 | no | hits all around |
| P2 SUGAR SHIFT | Pomppupotku (`pounce`) | 8 / 30 / 14 | 18 | 30 / 4 | 18 | 6 | yes | leap, 3 px per tick; hits on the way down |
| P3 RED HOOD | Maanjäristys (`quake`) | 16 / 3 / 24 | 14 | 52 / 52 | 30 | 4 | yes | only 6 px high: jump over it |
| P4 GREEN COAT | Kepinheilautus (`staff`) | 14 / 6 / 22 | 14 | 64 / 8 | 24 | 44 | no | long arc |
| P5 STATION MASTER | Pillin vihellys (`whistle`) | 20 / 3 / 16 | 6 | 56 / 56 | 34 | 0 | no | dazes for 36 ticks |
| P6 KIOSK VENDOR | Käsilaukkumylly (`handbag`) | 8 / 30 / 20 | 6 per hit | 30 / 18 | 18 | 4 | no | hits every 10 ticks, 1.8 px per tick |
| P7 SAUNA REGULAR | Liukutaklaus (`slide`) | 8 / 18 / 24 | 10 | 26 / 0 | 14 | 6 | yes | 4 px per tick, only 8 px high |
| P8 MOPED YOUTH | Ajopuskuri (`rush`) | 14 / 30 / 24 | 16 | 24 / 0 | 16 | 30 | no | 4.2 px per tick |

**Daze.** A dazed fighter cannot move or act, and whatever they were doing ends. A knockdown or knockout ends the daze early. For 180 ticks (3 s) after a daze no new one has any effect, so it cannot be chained.

**No endless lock.** With an 8 s recharge, the daze immunity and the existing protection after a knockdown, a fighter hit by every move as often as it allows still gets time to act (`tests/special-moves.test.ts`).

## Presentation

- Own frames for each move: `public/assets/specials/pN.png` and `pN.json`, one tag `special`, durations adding up to the move's ticks. Generator: `node scripts/art/specials.mjs`.
- Effects, the daze marks and the ready star are drawn from the state alone (`presentation/specialEffects.ts`), the same locally and online.
- **Ready mark:** a blue star beside the fighter's name tag, pulsing. Still with reduced motion or effects off, which also reduce each move to the outline of its hit area.
- One synthesizer sound per move, heard when it starts.
- **Move name** (SPECIAL-CALLOUT): the Finnish name from the table above, over the user, the same locally and online. See below.

## Move name over the user

- One name for each use seen starting or running. It stays for 60 simulation ticks (1 s) from then: a pause holds it, and a hit that cancels the move does not remove it. A knockout or elimination of the user does.
- At most 4 names are on the screen at once. Fighters played on this screen go first, then the earliest. A name never covers another name, a slot tag, a player name, a ready star or a standing fighter; it moves up to 22 px higher, or beside a fighter who is too high up, and is left out if there is still no room. So with eight moves at once some go unnamed, and a name can blink out while fighters cross. The frames, effects and sound are unaffected.
- **FX OFF hides the names.** FX FULL and FX LOW show them. They have no animation of their own at any setting, so reduced motion shows them the same way; the name follows its user.
- Online the name is read from the snapshot as received, like the sound, so a predicted start the server refuses names nothing. A repeated or late snapshot neither repeats nor renews a name.
- **Limitation:** snapshots are a sample. A move that starts and ends between two received snapshots, or that is cancelled before the first snapshot that would have shown it, gets no name (the sound is missed the same way). The hit event is not used to fill the gap.

## Practice mode

The move list shows the special move of the costume worn, with its keys and pad buttons. The player's move is ready again as soon as it ends, and a daze has no immunity after it; a bot opponent recharges as in a match ([PRACTICE_MODE.md](PRACTICE_MODE.md)).

## Network and bots

- No protocol version or transport change. Snapshots gain the optional fighter fields `special`, `specialCooldown` and `dazeFrames`, and events may carry the eight move names. A state without specials has the same bytes as before. Host and players must run the same build.
- The own fighter's charge or leap is predicted like any movement.
- Bots use their moves ([BOT_BEHAVIOUR.md](BOT_BEHAVIOUR.md)). The server option `fighterTypes: false`, used by the pinned benchmarks, plays without special moves.

## Balance

Measured in bot matches where each costume brings its fighter type and its special move, in every free-for-all mode and arena, every costume equally often in every slot (`tests/costumeBalance.ts`). The values were tuned on seeds from 1 and then measured again on fresh seeds from 5001, with and without specials. Share of matches won:

| Costume (type, move) | 8 players, with | 8 players, without | 1 v 1, with | 1 v 1, without |
|---|---|---|---|---|
| P1 (reach, coat spin) | 17.4 % | 15.4 % | 47.6 % | 48.2 % |
| P2 (balanced, pounce) | 10.2 % | 13.0 % | 59.5 % | 54.8 % |
| P3 (heavy, quake) | 11.5 % | 11.7 % | 49.4 % | 46.4 % |
| P4 (balanced, stick) | 14.3 % | 12.5 % | 47.0 % | 52.4 % |
| P5 (reach, whistle) | 15.1 % | 14.3 % | 52.4 % | 43.5 % |
| P6 (heavy, handbag) | 9.1 % | 11.7 % | 42.9 % | 47.0 % |
| P7 (fast, slide) | 11.7 % | 12.0 % | 48.8 % | 51.8 % |
| P8 (fast, rush) | 10.4 % | 9.4 % | 51.8 % | 56.0 % |

384 eight-player matches and 672 duels per column; an even share is 12.5 % and 50 %. One costume is in about 170 duels, so a few points either way is noise, and seeds matter: without specials P1 won 10.7 % of the eight-player matches on the first seeds and 15.4 % on these. A bot used its move 5 to 7 times a match.

By type with specials, 8 players: reach 16.3 %, balanced 12.3 %, fast 11.1 %, heavy 10.3 %; duels: balanced 53 %, fast 50 %, reach 50 %, heavy 46 %.

P1 is still the strongest in a crowd and P2 one against one, both about as far above the rest as some costume is without specials. These are bots against bots; how the moves feel against people is unmeasured. `tests/special-balance.test.ts` guards against a dominating costume on a smaller sample.
