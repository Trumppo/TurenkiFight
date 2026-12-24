# Item rules and the first melee item

Combat slice 4 (`ITEM-RULES-MELEE`), 2026-12-24. Implements the "Pick-up items" section of
[GAME_DESIGN_DECISIONS.md](GAME_DESIGN_DECISIONS.md) and step I5 of [ITEMS_AND_ANIMATION_PLAN.md](ITEMS_AND_ANIMATION_PLAN.md).
It replaces the pickup button of the M12 bottle slice. Exact values are provisional and data-driven.

## Controls

| Input | Empty hands | Item in hand |
| --- | --- | --- |
| Walk over an item | picks it up | nothing: one item at a time |
| Punch | punch | racket: swing; bottle: throw |
| Kick | kick | kick |
| Punch + kick | standing throw, or throw a downed body | throws the item; no fighter throws |
| Punch + jump | guard | guard |

The pickup button (`T`, `I`, gamepad `LB`) is gone. `grab` is still accepted on the wire and ignored, and a saved key
mapping that contains it keeps its other keys.

## Rules

- **Pickup:** standing, empty-handed and not attacking, staggered, guarding or throwing. Nearest item first; the lower
  player id wins a tie. Either side of the fighter counts.
- **Drop:** a knockdown or knockout drops the item. The one who lost it cannot take it back for 2.5 s; others can.
- **Lifetime:** 15 s from the first pickup, not reset by drops or new owners. An item nobody picked up goes after 30 s.
- **Warning:** the last 3 s blink, faster each second. A swing or throw already started keeps the item until it ends.
  A thrown item never expires in flight.
- **Throw:** 6 ticks of wind-up, then the item flies on the bottle's arc and breaks on impact. A hit during the
  wind-up cancels the throw and the item stays in the hand. Guard blocks a thrown item without HP damage.
- **Racket:** a slow, long strike with a long stagger and no knockdown. Guard blocks it.

## Values

Items: `src/game/simulation/items.ts`. Moves: `MOVES` in `step.ts`. What an arena spawns, where, and what lies there from
the start: `arenas.ts`.

| Value | Setting |
| --- | --- |
| Lifetime from first pickup | 900 ticks (15 s) |
| Blink warning | 180 ticks (3 s) |
| Ground despawn, never picked up | 1800 ticks (30 s) |
| Dropper cannot retake | 150 ticks (2.5 s) |
| Pickup reach (x, depth) | 14, 10 px |
| Spawning | every 600 ticks, at most 3 unbroken (stage items count), 3 points per arena |
| Bottle thrown | 20 HP, 200 points |
| Racket thrown | 14 HP, 140 points |
| Racket swing: startup / active / recovery | 8 / 5 / 20 ticks |
| Racket swing: damage, points | 16 HP, 160 points |
| Racket swing: reach, depth, height | 48, 18, 24 px |
| Racket swing: stagger, push | 20 ticks, 8 px |
| Item throw: startup / active / recovery | 6 / 1 / 14 ticks |

Spawn order, repeated from the start:

| Arena | Items | Spawn points (x, depth), in order | On the stage from the start |
| --- | --- | --- | --- |
| Station | bottle, racket | (110, 190), (274, 138), (192, 176) | racket (192, 166) |
| Työväentalo | as the station (it plays like the station) | as the station | as the station |
| Mesku | bottle, bottle, racket | (120, 140), (264, 188), (192, 138) | bottles (128, 166), (256, 166) |
| K-kauppa | bottle, racket | (120, 188), (264, 188), (192, 196) | bottle (192, 166) |

## Stage items

- They lie there from the countdown on, once per match: a new wave adds none.
- The 30 s ground timer starts when the fight starts. From then on they follow the rules above.
- No fighter starts within pickup reach of one.
- Every place is inside the shrinking zone until its fifth stage, and K-kauppa's are below the shelf's band.
- A state created straight into `fighting` (tests, benchmarks) has none.

## Bots

Bots walk to a nearby item when nothing is attackable. With a racket they swing at its longer reach and throw it only
when its time is nearly up. With a bottle they kick up close and throw with punch when the target is in range.

## Presentation

The racket is drawn in the item sheet (`scripts/art/items.mjs`: held, spin, ground, break). Swing and throw use the
`swing` and `throw` frames of a fighter sheet; a fighter without them shows the punch.

An item whose time runs out, on the floor or in the hand, leaves a short puff (`vanish` in the same sheet) and plays
`item-expire`. A swing hit, and a thrown racket ending its flight, play `racket-hit`. Both sounds are original
synthesizer definitions in `audioAssets.ts` (no samples), released as in [LICENSE-ASSETS](../LICENSE-ASSETS).

The key hint shows while an item is in a fight. It sits in the bottom corner of the game, below the fighters (between the
HUD and the canvas on narrow screens), so it takes no row in the scoreboard.

## Snapshot

Objects may carry `expiresAt`, `blockedFor` and `blockedUntil`; `kind` may be `racket`; fighters may report the moves
`swing` and `toss`. Server and clients must run the same version, as before.

## Not in this slice

- A spawn interval per arena: every arena uses 600 ticks.
- Balance: nothing here has been playtested by people.
