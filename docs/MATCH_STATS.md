# Match statistics (MATCH-STATS)

Status: implemented on `logic/match-stats`, awaiting review. Not an accepted milestone.

## What the player sees

The result card, local and online, has a second view behind one button (`T` on the keyboard, `Y` on a gamepad, or a click): places -> match statistics -> series totals (only in a best of 3 or 5) -> places.

| Column | Meaning |
|---|---|
| OSUI | Hits landed (strikes, thrown items, grips) |
| OTTI | Hits taken |
| VAHINKO | Health actually removed by the fighter's hits; no overkill |
| HEITOT | Items thrown, standing throws that connected and bodies thrown |
| ERIK. | Special moves started |
| ESINEET | Items picked up |
| KO | Knockouts |
| TORJ. | Strikes and thrown items stopped by the fighter's guard |

Damage from the shrinking zone and arena hazards, and the knockdown of someone hit by a thrown body, are not hits and are not counted. Wave enemies have no row.

Prizes: `TYRMÄÄJÄ` (KO), `HEITTOKONE` (throws), `MUURI` (blocks), `JYRÄ` (damage), `TEMPPUTAITURI` (specials), `HAMSTERI` (items) and `NYRKKEILYSÄKKI` (hits taken). A prize needs more than zero and at least two players, and is shared by at most two.

## How it is counted

`src/game/simulation/matchStats.ts` compares two consecutive states and their events. The simulation, its events and the snapshot format are unchanged, so a match plays and replays exactly as before.

Every tick has to be seen. The local scene counts its own ticks; online only the match server counts, so nothing is lost between snapshots. The server sends a `match-stats` message before `match-end`, and again to someone who joins on the results screen. It goes only to connections that asked with `?stats=1`, so an older client never receives it, and with an older server a newer client just shows no button.

Series totals follow the series score: they start again with a new series or in the lobby, and a seat taken over by someone else starts from zero.
