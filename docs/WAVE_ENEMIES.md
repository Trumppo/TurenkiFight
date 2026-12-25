# Wave mode: enemy types and the boss (WAVE-DEPTH-N7)

Stage N7 of [DEVELOPMENT_PLAN_SHORT_MID_TERM.md](DEVELOPMENT_PLAN_SHORT_MID_TERM.md), on top of
[M13_WAVE_MODE.md](M13_WAVE_MODE.md). Implemented; owner playtest and balance approval are open.

## Types

All values are data in `src/game/simulation/waveEnemies.ts`.

| Type | Health | Speed | Damage | Pushed | Reach | Temperament | Notes |
|---|---|---|---|---|---|---|---|
| grunt | 100 | the slot's | the slot's | the slot's | the slot's | the slot's | The ordinary fighter; adds nothing to the state |
| runner | 60 | 120 % | 80 % | 130 % | 0 px | jumper | Quick and frail |
| bruiser | 110 | 84 % | 110 % | 60 % | +2 px | brawler | Slow and hard to push |
| boss, THE FOREMAN | 150, +60 per further player | 82 % | 120 % | 35 % | +6 px | brawler | Never knocked down, grabbed or lifted; takes no items |

The bot difficulty chosen for the match still applies to every type.

## Waves

`WAVE_RULES` in `modes.ts`. The roster's enemy slots cap how many of a lineup appear, in slot order.

| Match length | Wave 1 | Wave 2 | Wave 3 | Enemy health |
|---|---|---|---|---|
| 2 and 3 min | grunt | runner, bruiser | boss, runner | 100 % |
| 1 min | grunt | runner | boss | 70 % |

Waves are 2 s apart. Before the boss the pause is 3 s, with a warning line in the wave HUD, a banner over the
arena and one warning sound.

## State

- `Fighter.enemy` (`runner`, `bruiser`, `boss`): only on the enemy team in wave mode.
- `wave.short: true`: only in a one-minute match.

Both are omitted otherwise, so other modes and the first wave of a longer match keep their old snapshot bytes.
The decoder rejects an unknown type, a type outside the enemy team and health above the type's maximum. A client
older than this change rejects snapshots that carry either field.

## Art

`node scripts/art/enemies.mjs` writes `public/assets/enemies/`. With `?art=classic`, or if a sheet fails to load,
an enemy is drawn in its slot's costume.

## Winnability

"Three waves stay winnable alone with bots" was measured with a normal bot playing the one player
(`tests/waveBalance.ts`); a person may do better or worse. 100 matches per row, 1, 3 and 7 enemy slots:

| Match length | Lineups | Cleared, easy to hard |
|---|---|---|
| 2 and 3 min | full | 91-100 % |
| 1 min, before the short lineup | full | 3-13 % with 3 or 7 slots, 45-75 % with 1 |
| 1 min | short, 70 % health | 82-98 % (50 matches per row) |

`tests/wave-balance.test.ts` repeats a small sample in CI, also per arena, with items off and with arena events off.
