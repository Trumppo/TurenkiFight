# Bot report (PLAYTEST-BOT-REPORT)

A small repeatable report of bots fighting bots, as a baseline before anyone proposes changing values. It does not
measure fun or human play, and a bot number alone is no reason to retune the game.

## Run

```
npx vite-node benchmarks/playtest/botReportCli.ts -- --seeds=1
```

Writes `bot-report.json` and `bot-report.md` to the project's `artifacts/playtest/` (ignored by git), whatever the
working directory. The report text is Finnish.

| Argument | Default | Values |
|---|---|---|
| `--seeds=1,2` | `1` | 1–5 different whole numbers |
| `--modes=` | all three | `score-brawl`, `last-man-standing`, `deathmatch` |
| `--arenas=` | all five | `station`, `mesku`, `kkauppa`, `tyovaentalo`, `koulu` |
| `--out=` | `artifacts/playtest` | that directory or one under it, relative to the project |

### Where it can write

Only under the project's `artifacts/playtest`. Refused: absolute, drive and network paths, `..`, any other directory,
names Windows would trim or treat as a device or stream, a symbolic link or junction anywhere from `artifacts` down,
and an existing `bot-report.*` that is a link (symbolic or hard) or not a plain file. An earlier plain report is
replaced. The checks are made once before writing; they do not defend against another process swapping a directory for
a link during the write.

## What is run

One match per seed, mode and arena (15 per seed): eight bots, one of each costume with its fighter type and special
move, normal difficulty, items and arena events on, two-minute clock. Costumes rotate through the start places. A
match depends only on its seed, mode and arena, so a partial run repeats the same matches.

## What is counted

The JSON has totals, `byMode`, `byArena`, `byCostume`, `bySeat` and one row per match: duration, time to first hit, hits,
blocks, guards, knockdowns, knockouts, specials and their hits, crowding, and per costume also hits taken, damage,
throws and items. Hits, blocks, damage, throws, items, knockouts and specials started are the game's own
[match statistics](MATCH_STATS.md). Crowding uses the definition of `tests/botMetrics.ts`.

`bySeat` adds up each seat `P1`–`P8`, which starts every match from the same spot (`spawn` in the JSON), with the
costumes and bot personalities that sat there. It lets the start places be compared, but does not show that a place
caused a difference: costume and personality change with it, and personality follows seat and seed, so with one seed
each seat keeps one personality.

A value that was never observed is `null` in JSON and `puuttuu` in Markdown, never zero: an arena or mode that was
not run, the first hit of a match without one, the duration of a match cut short and the end reason of Score Brawl.

## Comparing two reports

The same settings on the same code give the same bytes; there is no time stamp, path or machine detail. Compare only
reports with equal `config`, and note the commit of each yourself.

## Not measured

Human play, picture, sound, controls, network play, wave mode, practice, fewer than eight fighters, other bot
difficulties and match options, and who caused an arena-event or zone knockout. The sample is small: no statistical
significance is assessed. Costume, start place and bot personality are mixed with each other and the rotation is not
balanced, so no cause can be read from a difference.
