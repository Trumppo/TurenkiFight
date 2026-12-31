# Daily challenge composition (DAILY-CHALLENGE-CORE)

**Status:** rules only, in `src/game/simulation/dailyChallenge.ts`. Nothing in the game calls it yet: there is no
UI, server or leaderboard. The choices below are a proposal that the owner has not approved, and no person has
test-played them. Merging is not acceptance.

## What it is

```ts
const challenge = dailyChallenge('2027-06-15', 1);
let state = createState(challenge.setup);
// each tick: botInputs(state, challenge.botIds, challenge.seed)
```

A pure function of the date text and the version. It reads no clock, time zone, `Math.random` or storage. The
caller decides what "today" is, including in which time zone the day changes.

**This is not a daily database or a competitive result.** Nothing is stored or published, any date (past or
future) can be computed by anyone, and no score is recorded or verified. Two players with the same date and
version get the same setup and bot seed; their matches still differ with their inputs.

## Input

- `date`: exactly `YYYY-MM-DD`, a real day of the proleptic Gregorian calendar, years `0001`–`9999`. Leap days
  exist in years divisible by 4, except centuries not divisible by 400.
- `version`: a published version number. There is only `1`.

Anything else throws.

## Result

| Field | Meaning |
| --- | --- |
| `version`, `date` | what was asked for |
| `id` | `daily-v<version>-<date>` |
| `seed` | unsigned 32-bit bot seed |
| `playerId`, `botIds` | `P1` is the person; the bots are `P2` onwards |
| `setup` | ready for `createState` |

The result is frozen.

## Version 1

| Choice | Options |
| --- | --- |
| Mode | Score Brawl, Last Man Standing, Deathmatch, Wave |
| Arena | station, Mesku, K-kauppa, työväentalo, school yard |
| Bots | 1–3; exactly 2 in Wave |

In Wave, `P1` is the `players` team and the two bots are the `enemies`: two slots field both fighters of the
second and the boss wave. Everything else is the default: two minutes, normal bots, items and arena events on, no
fighter types or special moves. A caller may add `archetypes` and `specials` from the costumes it shows; they
change how the match plays.

Larger rosters, other wave sizes, other match lengths and bot difficulties are left out on purpose. The tests
show that every composition can be created and that bots play its opening seconds; they do not measure whether a
challenge is winnable or fun.

## Versioning

The version pins which mode, arena and bot count a date gets, and its seed. The tables are written out in the
module, not read from the game's mode or arena lists, so adding content does not move any date.

- Never edit, reorder or remove a published version's tables, or change the hashing it uses.
- New content or other choices go in a new version number. Old versions keep their results.
- The pinned dates in `tests/daily-challenge.test.ts` fail if version 1 changes.

A version does **not** freeze the game itself. Balance, arena events, wave lineups and bot behaviour can change
later, and then the same composition plays differently.
