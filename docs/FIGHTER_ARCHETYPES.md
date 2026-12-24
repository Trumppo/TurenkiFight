# Fighter types (stage N2)

The four types approved in [GAME_DESIGN_DECISIONS.md](GAME_DESIGN_DECISIONS.md): balanced, fast, heavy and reach.
Each of the eight costumes has one. Special moves are not part of this stage.

## Values

Data: `src/game/simulation/archetypes.ts`. Tuning is implementer choice, open to playtests.

| Type | Walking speed | Own strike damage | Push taken | Forward reach |
| --- | --- | --- | --- | --- |
| balanced | 100 % | 100 % | 100 % | 0 px |
| fast | 115 % | 100 % | 110 % | 0 px |
| heavy | 90 % | 104 % | 80 % | 0 px |
| reach | 96 % | 95 % | 100 % | +4 px |

What that means in play:

| Type | Speed px/tick | Punch / kick / jump kick / swing damage | Kick push px | Punch / kick reach px |
| --- | --- | --- | --- | --- |
| balanced | 1.56 | 10 / 15 / 20 / 16 | 4 | 32 / 42 |
| fast | 1.79 | 10 / 15 / 20 / 16 | 4.4 | 32 / 42 |
| heavy | 1.40 | 10 / 16 / 21 / 17 | 3.2 | 32 / 42 |
| reach | 1.50 | 10 / 14 / 19 / 15 | 4 | 36 / 46 |

- Damage is rounded to whole health points; health stays an integer.
- Damage and reach apply to punch, kick, jump kick and the racket swing. Thrown items, fighter throws, throw grip
  reach and points per hit are the same for every type.
- Push taken applies to the knockback of every hit, not to the small pushback of a guarded strike.
- Jump height, health, hit timing, knockdown and guard are the same for every type.

## Costumes

Data: `LOOK_ARCHETYPES` in `src/game/session/playerIdentity.ts`.

| Costume | Type | Why it suits |
| --- | --- | --- |
| P1 RED COAT | reach | tall duellist with long legs |
| P2 BLUE JACKET | balanced | athletic all-rounder |
| P3 RED HOOD | heavy | hulk with huge arms |
| P4 GREEN COAT | balanced | steady old hand |
| P5 STATION MASTER | reach | the tallest |
| P6 KIOSK VENDOR | heavy | short, round and hard to push |
| P7 HOODED STUDENT | fast | thin and light |
| P8 COMMUTER | fast | lanky, long brisk steps |

A slot without a chosen costume wears its own, so P1 is a reach fighter by default.

## How it reaches the match

- The type is match configuration (`MatchSetup.archetypes`), fixed when the match is created. A change of costume
  applies from the next match.
- The fighter carries `archetype` for `fast`, `heavy` and `reach`. It is absent for balanced, so a match without
  types keeps its earlier bytes.
- Snapshots validate the field as a closed set, so replays and online clients get the same types.
- Local play derives it from the selected costumes, the server from the costume everyone is shown (bot seats
  included).
- Bots use their own reach, and the reach of an incoming strike.
- The protocol messages and the transport are unchanged; only the snapshot state has the new optional field. A
  page built before this change rejects such a snapshot.
- The network benchmarks start the server with `fighterTypes: false`, which keeps their pinned references.

## Shown at fighter choice

- Local lobby: the costume list is grouped by type, and each fighter's type is written under its feet. The tooltip
  has the numbers.
- Online: the fighter list and the lobby roster name the type.

## Balance in bot matches

Measured 2026-12-24 with `tests/archetypeBalance.ts` on the bots of pull request #250, in score brawl, last man
standing and deathmatch on all four arenas. Only the types differ between entrants: every type visits every slot.
Wave mode was not measured.

| Match | balanced | fast | heavy | reach |
| --- | --- | --- | --- | --- |
| Four players, one of each, 864 matches: share of wins (even is 25 %) | 24.9 % | 25.1 % | 25.5 % | 24.5 % |
| Eight players, two of each, 288 matches: share of wins (even is 25 %) | 24.3 % | 19.1 % | 31.3 % | 25.3 % |
| One against one, 288 matches per pair: share won over all pairs | 48.4 % | 54.3 % | 50.6 % | 46.6 % |

| One against one | share for the first named |
| --- | --- |
| balanced v fast | 44.3 % |
| balanced v heavy | 48.6 % |
| balanced v reach | 52.4 % |
| fast v heavy | 54.9 % |
| fast v reach | 52.4 % |
| heavy v reach | 55.2 % |

The first values tried (heavy 115 % damage, 70 % push; fast 90 % damage, 120 % push) gave heavy 67 % of its duels,
so they were changed. `tests/fighter-balance.test.ts` repeats a small sample with wide bounds in CI.

## Limitations

- Bot results are not human results. Bots do not plan around their speed, so people may get more out of fast.
- In eight-player matches heavy wins more and fast less than an even share.
- The types have no look of their own during a match; the costume is the cue.
