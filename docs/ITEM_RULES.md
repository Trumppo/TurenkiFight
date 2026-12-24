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

Items: `src/game/simulation/items.ts`. Moves: `MOVES` in `step.ts`. Which items an arena spawns: `arenas.ts`.

| Value | Setting |
| --- | --- |
| Lifetime from first pickup | 900 ticks (15 s) |
| Blink warning | 180 ticks (3 s) |
| Ground despawn, never picked up | 1800 ticks (30 s) |
| Dropper cannot retake | 150 ticks (2.5 s) |
| Pickup reach (x, depth) | 14, 10 px |
| Spawning (unchanged) | every 600 ticks, at most 3 unbroken, 3 fixed points |
| Bottle thrown | 20 HP, 200 points |
| Racket thrown | 14 HP, 140 points |
| Racket swing: startup / active / recovery | 8 / 5 / 20 ticks |
| Racket swing: damage, points | 16 HP, 160 points |
| Racket swing: reach, depth, height | 48, 18, 24 px |
| Racket swing: stagger, push | 20 ticks, 8 px |
| Item throw: startup / active / recovery | 6 / 1 / 14 ticks |

Spawn order, repeated from the start:

| Arena | Items |
| --- | --- |
| Station | bottle, racket |
| Työväentalo | bottle, racket (it plays like the station) |
| Mesku | bottle, bottle, racket |
| K-kauppa | bottle, racket |

## Bots

Bots walk to a nearby item when nothing is attackable. With a racket they swing at its longer reach and throw it only
when its time is nearly up. With a bottle they kick up close and throw with punch when the target is in range.

## Presentation

The racket is drawn in the item sheet (`scripts/art/items.mjs`: held, spin, ground, break). Swing and throw use the
`swing` and `throw` frames of a fighter sheet; a fighter without them shows the punch. A swing hit uses the kick sound.

## Snapshot

Objects may carry `expiresAt`, `blockedFor` and `blockedUntil`; `kind` may be `racket`; fighters may report the moves
`swing` and `toss`. Server and clients must run the same version, as before.

## Not in this slice

- Items placed on a stage from the start (the design asks for fixed and spawned items; only spawning exists).
- Per-arena spawn points; every arena uses the same three.
- An effect or sound for an item whose time runs out.
- A separate racket sound.
- Balance: nothing here has been playtested by people.
