# Online feel (N8)

The server stays the only authority, and the simulation and the protocol are unchanged.

## What changed

| Part | Behaviour | Switch off (development) |
| --- | --- | --- |
| Input timing (`inputLead.ts`) | The client estimates which tick the server will be at when a frame arrives, from snapshot ticks, the server's measured pace (a loaded host ticks slower than 60 Hz) and the smallest recent round trip, and adds 2-5 ticks for jitter. Before, frames were sent a few ticks past the last snapshot and were refused as late on a slower link | `online.html?lead=fixed` |
| Late input (`inputHold.ts`) | While a slot's frame is missing the server repeats its last one, at most 6 ticks (100 ms). Repeating held buttons never counts as a new press. A frame for a consumed or too distant tick is still refused, but its keys are held the same way | `--input-hold=0` on `serve:lan` / `serve:match` |
| Own fighter (`ownPrediction.ts`) | Position, height and facing are drawn from the input already sent, by running the simulation on a copy that holds only that fighter. Corrections ease in over about 80 ms; more than 48 px snaps | `online.html?predict=off` |

## Wrong timing on a busy page

The server takes a frame only if it arrives 0-8 ticks before its tick. A page too busy to read pongs and snapshots as
they arrive misjudges that by far more: in a browser with its CPU throttled, frames arrived from 32 ticks behind to 40
ahead, and in one run 75 of 89 were refused. The independent tester met a run on the first version of this change in
which the fighter did not move at all for 15 s.

- The server now holds the keys of a refused frame (ownership and content are checked as for any other), so the fighter
  walks whatever the client's estimate is. They take over on the first tick no accepted frame covers, and a newer accepted frame replaces them. The answer to the client is the same refusal as before; the protocol is
  unchanged. With `--input-hold=0` refused frames count for nothing.
- The client reads the server's pace from total time over total ticks; the earlier median of intervals broke when a busy
  page read several snapshots at once.
- A page that only gets to run every 300-450 ms still walks haltingly: too little input leaves it, and one frame is held
  for at most 100 ms.

## What is not predicted

- Hits, damage, health, scores, items and other fighters are drawn only as the server sent them.
- The own attack animation and the sounds still wait for the server.
- While another fighter decides the movement (grabbed, carried, thrown, throwing) or after a knockout, the server's
  state is drawn. The same happens when no newer snapshot has arrived for 500 ms.
- There is no lag compensation: the others are seen in the past, so on a slow link a strike can look in reach and
  still miss.

## Measurement

The table is from before the change for a busy page above. "After" was run once more with it, same order of rows:
p50 29, 28, 37, 27 and 27 ms, p95 45, 44, 40, 41 and 46 ms, no still ticks and no backwards frames. Two of those rows
were first starved by other work (server at 32-39 Hz) and were run again.

One machine, artificial delay: the real match server, a local TCP proxy and the real page in headless Chromium.
**These are not network results.** Reproduce with:

```
npx vite-node benchmarks/feel/measureOnlineFeel.ts
```

"Before" is `?predict=off&lead=fixed` with `--input-hold=0`, "after" is the default.

Two full runs on 2026-12-25 (4-core PC shared with other work, 80-100 % load at the start). Each value is
`run 1 / run 2`. "Press to drawn" is from a key press to the first frame that draws the own fighter elsewhere
(20 presses a run). "Still" is the share of server ticks on which the fighter did not move while a key was held.
"dead" means the fighter did not move at all: the server refused every frame as late.

| Added one-way delay | RTT | Press to drawn p50, before | after | p95, after | Still, before | after |
| --- | --- | --- | --- | --- | --- | --- |
| 0 ms | 1 ms | 178 / 171 ms | 29 / 25 ms | 37 / 41 ms | 0 / 0 % | 0 / 0 % |
| 20 + 0-10 ms | 65 ms | 175 ms / dead | 28 / 23 ms | 54 / 44 ms | 0 / 100 % | 0 / 0 % |
| 40 + 0-20 ms | 115 ms | 207 / 192 ms | 30 / 25 ms | 57 / 46 ms | 41 / 40 % | 0 / 0 % |
| 75 + 0-30 ms | 200 ms | dead / dead | 27 / 27 ms | 46 / 45 ms | 100 / 100 % | 0 / 0 % |
| 20 + 0-10 ms, 150 ms stall every 1.5 s | 60 ms | 170 ms / dead | 28 / 28 ms | 72 / 62 ms | 12 / 100 % | 0 / 0 % |

In every "after" row of both runs no drawn frame went backwards, the drawn fighter ended where the server had it and
the connection stayed up. The server ran at 60 Hz in every row.

- "Before" depends on how the match happened to start: from about 60 ms round trip on, the same scenario can work in
  one run and take no input in the next.
- A server that manages only 30-55 Hz and a server that stands still for 0.1-1 s are covered by
  `tests/online-feel.test.ts` in virtual time, not by this measurement.
- With the whole run restricted to one processor core the rows were erratic and are not used.
