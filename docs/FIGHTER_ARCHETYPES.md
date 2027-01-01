# Fighter types (stage N2)

The four types approved in [GAME_DESIGN_DECISIONS.md](GAME_DESIGN_DECISIONS.md): balanced, fast, heavy and reach.
Each of the eight costumes has one. The special move each costume also brings is in
[SPECIAL_MOVES.md](SPECIAL_MOVES.md); the measurements below were made before it.

## Values

Data: `src/game/simulation/archetypes.ts`. Tuning is implementer choice, open to playtests.

| Type | Walking speed | Own strike damage | Push taken | Forward reach |
| --- | --- | --- | --- | --- |
| balanced | 100 % | 100 % | 100 % | 0 px |
| fast | 113 % | 100 % | 106 % | 0 px |
| heavy | 92 % | 103 % | 85 % | 0 px |
| reach | 96 % | 95 % | 100 % | +4 px |

What that means in play:

| Type | Speed px/tick | Punch / kick / jump kick / swing damage | Kick push px | Punch / kick reach px |
| --- | --- | --- | --- | --- |
| balanced | 1.56 | 10 / 15 / 20 / 16 | 4 | 32 / 42 |
| fast | 1.76 | 10 / 15 / 20 / 16 | 4.24 | 32 / 42 |
| heavy | 1.44 | 10 / 15 / 21 / 16 | 3.4 | 32 / 42 |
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
| P2 SUGAR SHIFT | balanced | sturdy all-rounder |
| P3 RED HOOD | heavy | hulk with huge arms |
| P4 GREEN COAT | balanced | steady old hand |
| P5 STATION MASTER | reach | the tallest |
| P6 KIOSK VENDOR | heavy | short, round and hard to push |
| P7 SAUNA REGULAR | fast | light and quick in slippers |
| P8 MOPED YOUTH | fast | lanky, long brisk steps |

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

The target: in four- and eight-player matches every type wins about 22-28 % (even is 25 %), and one against one
about 45-55 %. Only the types differ between entrants: every type visits every slot.

Measured 2026-12-24 with the setups in `tests/archetypeBalance.ts` on the bots of pull request #250, in score brawl,
last man standing and deathmatch on all four arenas. Wave mode was not measured. The values were chosen on the seeds
as generated and with 500000 added; the table below uses seeds with 2000000, 3000000 and 4000000 added, which
played no part in the choice.

| Match | balanced | fast | heavy | reach |
| --- | --- | --- | --- | --- |
| Four players, one of each, 3456 matches: share of wins | 24.9 % | 26.3 % | 24.6 % | 24.3 % |
| Eight players, two of each, 3456 matches: share of wins | 22.9 % | 26.7 % | 25.1 % | 25.3 % |
| One against one, 1728 matches per pair: share won over all pairs | 49.8 % | 53.7 % | 48.5 % | 47.9 % |

| One against one | share for the first named |
| --- | --- |
| balanced v fast | 46.0 % |
| balanced v heavy | 51.1 % |
| balanced v reach | 52.2 % |
| fast v heavy | 53.3 % |
| fast v reach | 54.0 % |
| heavy v reach | 50.0 % |

Small samples mislead: with 288 eight-player matches the previous values read 19 % for fast and 31 % for heavy, with
3456 they read about 24 % and 28 %. One set of 1152 matches can move by a few points between seeds.

History: the first values (heavy 115 % damage, 70 % push; fast 90 % damage, 120 % push) gave heavy 67 % of its duels.
The second (fast 115 % speed, 110 % push; heavy 90 % speed, 104 % damage, 80 % push) left heavy at 28 % of
eight-player wins. `tests/fighter-balance.test.ts` repeats a small eight-player and duel sample with wide bounds in CI.

## Limitations

- Bot results are not human results. Bots do not plan around their speed, so people may get more out of fast.
- The heavy damage bonus is small: with whole health points it shows only in the jump kick (21 instead of 20).
  Heavy is mainly felt as slower and harder to push.
- The types have no look of their own during a match; the costume is the cue.
