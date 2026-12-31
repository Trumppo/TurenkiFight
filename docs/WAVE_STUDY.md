# Wave lineup study (WAVE-LINEUP-STUDY)

A repeatable measurement of the wave mode's current lineups with bots in every seat.
It changes no rule or balance value, and its numbers are not evidence about human play,
fun or balance. Enemy types and lineups: [WAVE_ENEMIES.md](WAVE_ENEMIES.md).

## Run

The `--wave-study` flag is required: without it the file only defines functions.

```sh
npx vite-node benchmarks/playtest/waveStudy.ts -- --wave-study
```

The default is 12 matches (seeds 1, 2, 3; 1 and 2 players; 3 enemy slots; 1 and 2 minutes),
printed as Markdown. Nothing is written to disk and nothing uses the network.

A wider run, written as `wave-study.json` and `wave-study.md`:

```sh
npx vite-node benchmarks/playtest/waveStudy.ts -- --wave-study --seeds=1,2,3,4,5,6,7,8,9,10 --players=1,2,4 --enemies=1,3 --minutes=1,2,3 --out=artifacts/playtest/wave-study
```

| Option | Values | Default |
|---|---|---|
| `--seeds` | list of whole numbers, at most 20 | `1,2,3` |
| `--players` | list of 1-7; P1 plus bot allies | `1,2` |
| `--enemies` | list of 1-7 enemy slots | `3` |
| `--minutes` | list of 1, 2, 3 | `1,2` |
| `--difficulty` | `easy`, `normal`, `hard` (P1 is always normal) | `normal` |
| `--arena` | `station`, `mesku`, `kkauppa`, `tyovaentalo`, `koulu` | `station` |
| `--items`, `--events` | `on`, `off` | `on` |
| `--max-ticks` | cuts each match short | whole match |
| `--format` | `md`, `json`, for printing | `md` |
| `--out` | `artifacts/playtest` or a directory under it | print only |

Every combination of the list options is one group, run with every seed. A run is at most
200 matches, and `players + enemies` is at most 8 in every combination; anything else is
refused before a match is played. The same settings give the same bytes on the same code:
the report has no time, path or machine detail. Record the commit yourself when comparing runs.

## What is counted

Matches are set up and driven as in `tests/waveBalance.ts` (a test holds the two equal).
Summaries use finished matches only. A value that could not be measured is `null` in JSON and
`puuttuu` in Markdown, never zero.

| Value | Meaning |
|---|---|
| Cleared, cleared % | Finished matches in which all three waves were cleared |
| Waves | Waves cleared per match, 0-3 |
| Clear time, clock time | Match clock, countdown excluded; median, min and max. Clear time: cleared matches only |
| Wave: reached, cleared, duration | Per wave; duration from the wave's arrival to its last enemy down |
| Wave: fielded, taken down | Enemies by type, summed over the matches. Taken down: left the wave for any reason |
| Player falls | Times the player was knocked out, arena events included |
| Player KOs | Knockouts the game's own match statistics (`matchStats`) credit to the player |

## Limits

- Only the lineups in `WAVE_RULES` are measured. The work package calls this a study of
  alternative lineups, but `createState` and `step` take no lineup option, and this tool does
  not change the simulation or its shared rule tables. Comparing other lineups needs that
  option first.
- A wave fields at most two enemies, so more than two enemy slots field the same lineup;
  the roster and the start places still differ, and so can the result.
- Player count also changes the boss's health (`WAVE_ENEMIES.md`), so groups with different
  player counts differ in more than the number of players.
- No costumes, special moves or fighter types, as in `tests/waveBalance.ts`.
- Small samples; no statistical significance is assessed.
