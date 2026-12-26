# Bot behaviour

Owner feedback (2026-12-24): bots should move far more, use the whole move set, look for items and use them, and may bounce around. This describes the policy that answers it. It replaces the mobility and item descriptions in [BOT_MOBILITY_AND_THROWS.md](BOT_MOBILITY_AND_THROWS.md).

## Rules it keeps

- `botInput(state, playerId, seed)` is a pure function: no wall clock, no `Math.random`, no memory between ticks. Local play, the online server, replays and restored snapshots get the same inputs.
- Bots use the same buttons as a human. No simulation, protocol or snapshot change.
- A bot knows the reach of its own fighter type and of the strike coming at it ([FIGHTER_ARCHETYPES.md](FIGHTER_ARCHETYPES.md)).
- Decisions last for short seeded windows, so bots do not change their mind on every tick.

## Code

| File | Content |
|---|---|
| `src/game/input/botProfiles.ts` | every parameter, as data |
| `src/game/input/botSense.ts` | seeded noise, personality, target choice, dangerous ground |
| `src/game/input/botMovement.ts` | footwork, crowds, hazard and zone avoidance |
| `src/game/input/botPolicy.ts` | guard, throws, items, strikes, jumps, dodging |

## What a bot does

- **Footwork:** comes straight in, comes in at an angle through depth, goes around to the other side, or backs off and weaves. Between two opponents it weaves instead of backing into the second one.
- **Jumps:** jump-ins with a jump kick, approach hops, hops when hurt or cornered, and bouncing near an opponent.
- **Moves:** punch, kick, jump kick, guard, standing throw, picking up and throwing a downed fighter, swinging and throwing items, the costume's special move.
- **Special moves:** once per decision window (`specialPeriod`, 30 ticks) a ready move is used with chance `specialChance` if an opponent stands where it would reach; a leap or a charge is not started toward danger ([SPECIAL_MOVES.md](SPECIAL_MOVES.md)).
- **Items:** walks to them, leaves a far one to a fighter standing much closer, and skips those on dangerous ground.
- **Reactions:** after `reactionTicks` it may guard a strike, or step or hop out of the way of a strike, a thrown item or a thrown body.
- **Danger:** leaves an arena event's band (see `ARENA_EVENTS.md`) during the warning, does not start a grab or a lift whose walk would end in or cross it, and stays inside the Deathmatch zone, including the next stage.
- **Not too good:** it hesitates (`aggression`), misjudges distance (`mistakeChance`) and notices things late.

## Personalities

Dealt by roster order from a start the seed picks, so five neighbouring slots are all different. The seed changes every match: the online server derives it from the match number, the local game draws it (`presentation/localBotSeed.ts`). `?botSeed=N` in the address pins the local seed, for tests and for replaying a reported match; `StationScene.botSeed` holds the one in use.

| Parameter | brawler | dodger | collector | thrower | jumper |
|---|---|---|---|---|---|
| tactics press / flank / circle / space | .55/.30/.10/.05 | .15/.25/.30/.30 | .30/.30/.20/.20 | .30/.30/.25/.15 | .30/.25/.35/.10 |
| aggression | 0.85 | 0.65 | 0.65 | 0.65 | 0.70 |
| mistakeChance | 0.08 | 0.08 | 0.12 | 0.12 | 0.12 |
| reactionTicks | 5 | 3 | 5 | 5 | 5 |
| dodgeChance | 0.15 | 0.60 | 0.25 | 0.20 | 0.25 |
| guardChance | 0.20 | 0.40 | 0.20 | 0.20 | 0.12 |
| specialChance | 0.60 | 0.50 | 0.50 | 0.50 | 0.55 |
| standingGrabChance | 0.12 | 0.06 | 0.08 | 0.35 | 0.08 |
| bodyGrabChance / Radius | 0.5 / 64 | 0.35 / 64 | 0.4 / 64 | 0.9 / 110 | 0.4 / 64 |
| itemRadius / itemChance | 110 / 0.5 | 110 / 0.45 | 400 / 1 | 220 / 0.8 | 110 / 0.5 |
| itemBeforeFightRadius | 0 | 0 | 120 | 0 | 0 |
| jumpInChance (per tick in band) | 0.10 | 0.06 | 0.07 | 0.06 | 0.28 |
| approachJumpChance | 0.40 | 0.30 | 0.40 | 0.30 | 0.85 |
| evasiveJumpChance | 0.30 | 0.70 | 0.40 | 0.40 | 0.80 |
| bounceChance | 0.08 | 0.20 | 0.12 | 0.08 | 0.60 |

## Difficulty

The lobby chooses **easy**, **normal** or **hard** for every bot of a match, wave enemies included. Normal is the table above, unchanged. The other levels are data in `BOT_DIFFICULTIES` (`botProfiles.ts`) applied to each personality: shares are scaled (at most 1), and reaction time never drops below one tick.

| Change | easy | hard |
|---|---|---|
| aggression | × 0.5 | × 1.4 |
| mistakeChance | + 0.20 | − 0.08 |
| reactionTicks | + 8 | − 4 |
| dodgeChance / guardChance | × 0.3 / × 0.25 | × 1.3 / × 1.4 |
| standingGrabChance / bodyGrabChance | × 0.4 / × 0.5 | × 0.5 / × 0.5 |
| itemChance | × 0.6 | unchanged |
| jumpInChance | × 0.5 | × 2 |
| specialChance | × 0.4 | × 1.4 |
| circling and keeping distance turned into pressing | none | 75 % |

Measured in one-minute Score Brawl bot matches on the station, half the roster on each level and every seed played both ways round (ratio of points for 2 / 4 / 8 players): normal against easy 1.32 / 1.29 / 1.20, hard against normal 1.23 / 1.20 / 1.25, hard against easy 1.64 / 1.53 / 1.56. This is bots against bots; how the levels feel against people is unmeasured. `tests/match-options.test.ts` keeps the order.

The level is part of the match state (`botDifficulty`, omitted for normal), so snapshots and restored matches keep it. The simulation itself never reads it.

## Match options

Both lobbies choose the number of bots, their level, items on or off and the match length (1, 2 or 3 minutes; 2 is the default). Online the room creator chooses, the lobby summary shows the choice to everyone, a change takes every READY back and the room keeps the choice over rematches and returns to the lobby. The local lobby keeps level, items and length in the browser. Items off (`itemsOff` in the state) means no stage items and no spawns; picking up and throwing fighters is unaffected. Defaults are left out of states and messages, so their bytes are as before.

## Shared parameters (`BOT_TUNING`)

Distances are logical px, times are ticks (60 per second).

| Group | Parameters |
|---|---|
| Range and arena | `standoffDistance` 26, `depthTolerance` 6, `attackDepth` 12, `maxAttackDistance` kick reach, `arenaMinX/MaxX` 16/368, `arenaMinY/MaxY` 124/204 |
| Turning | `minHorizontalDistance` 1, `turnDistance` 8, `turnMargin` 4 |
| Footwork | `tacticPeriod` 48, `engageDistance` 96, `flankDepth` 24, `flankCloseDistance` 48, `ringRadius` 38, `ringReachSlack` 4, `ringSlack` 14, `ringDepth` 24, `keepDistance` 68, `keepSlack` 10, `wallRoom` 14, `weavePeriod` 24, `wanderPeriod` 60 |
| Targets and crowds | `targetPeriod` 120, `targetSpread` 48, `crowdX/Y` 20/10, `protectedBackOff` 20 |
| Strikes | `attackWindow` 10, `mistakeReach` 12 |
| Jumps | `jumpDecisionPeriod` 40, `jumpInReachFactor` 1.5, `hurtHealthThreshold` 40, `cornerMargin` 32, `dodgeJumpShare` 0.5 |
| Items | `throwDecisionPeriod` 24, `itemGrabRadius` 32, `itemDecisionPeriod` 90, `itemRivalMargin` 24; throw range, depth, stance and strike share per item are in `ITEM_RULES` (`items.ts`) |
| Danger | `dodgeRange` 64, `dodgeDepth` 14, `hazardMargin` 6, `zoneMargin` 10, `zoneLookaheadTicks` 120 |
| Grabs | `grabDecisionPeriod` 60, `grabTimeMargin` 6, `standingGrabApproach` 40, `standingGrabPeriod` 24, `guardedGrabChance` 0.8 |

## Measuring

`tests/botMetrics.ts` counts actions from simulation state over sixteen matches (every mode on every arena). `tests/bot-lively.test.ts` holds the numbers of the previous policy and the bounds the new one has to keep.

## Known limits

- All numbers come from bot-only matches. Whether the bots feel right against people needs a playtest.
- No path finding: a bot walks straight or around by its tactic.
