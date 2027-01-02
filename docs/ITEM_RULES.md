# Item rules and the items

Combat slice 4 (`ITEM-RULES-MELEE`), 2026-12-24. Implements the "Pick-up items" section of
[GAME_DESIGN_DECISIONS.md](GAME_DESIGN_DECISIONS.md) and step I5 of [ITEMS_AND_ANIMATION_PLAN.md](ITEMS_AND_ANIMATION_PLAN.md).
It replaces the pickup button of the M12 bottle slice. Exact values are provisional and data-driven.

`MORE-ITEMS-N5` (2026-12-24) added the umbrella, the street broom, the wooden chair and the milk crate; see
[The items](#the-items) and [Balance](#balance).

## Controls

| Input | Empty hands | Item in hand |
| --- | --- | --- |
| Walk over an item | picks it up | nothing: one item at a time |
| Punch | punch | weapon: strike; throwable: throw |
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
- **Throw:** a wind-up, then the item flies on its own arc and breaks on impact. A hit during the wind-up cancels
  the throw and the item stays in the hand, except for the chair (below). Guard blocks a thrown item without HP
  damage. Every thrown item knocks its target down.
- **Weapons:** guard blocks every strike. A weapon is thrown with punch and kick.
- **Carrying:** a heavy item slows its carrier's walk.

## The items

| Item | Punch does | Feel |
| --- | --- | --- |
| Bottle | throws it | the plain throw |
| Racket | swings | long, slow strike with a long stagger |
| Umbrella | pokes | longest reach, little damage, thin in depth, pushes the target away |
| Broom | sweeps | long wind-up, very wide, fells; low, so a jump clears it |
| Chair | heaves it | slow to carry and to get off, hardest hit; only a knockdown or a throw stops the wind-up |
| Milk crate | throws it | fastest and farthest, weak, flies on through everyone it fells |

## Values

One row per item in `src/game/simulation/items.ts` (`ITEM_RULES`, including the flight and what bots read). Move
timing and reach: `MOVES`, `KNOCKBACK_PX` and `KNOCKDOWN_MOVES` in `step.ts`. What an arena spawns, where, and what
lies there from the start: `arenas.ts`. A new item needs a row in `ITEM_RULES`, its `<kind>:<state>` rows in the item
sheet and a place in an arena; a weapon with its own timing also needs a move.

| Item | Thrown: HP / points | Flight: speed, start height, rise, hit radius | Walk speed |
| --- | --- | --- | --- |
| Bottle | 20 / 200 | 3, 26, 1.5, 8 | 100 % |
| Racket | 14 / 140 | 3, 26, 1.5, 8 | 100 % |
| Umbrella | 10 / 100 | 3.5, 26, 1.2, 7 | 100 % |
| Broom | 14 / 140 | 2.6, 26, 1.5, 10 | 92 % |
| Chair | 28 / 280 | 2.6, 30, 1.6, 14 | 85 % |
| Milk crate | 14 / 140 | 4, 26, 1.8, 10, pierces | 90 % |

| Move | Startup / active / recovery | HP / points | Reach, depth, height | Stagger, push |
| --- | --- | --- | --- | --- |
| Racket swing | 8 / 5 / 20 | 16 / 160 | 48, 18, 24 | 20 ticks, 8 px |
| Umbrella poke | 6 / 4 / 18 | 9 / 90 | 58, 9, 18 | 8 ticks, 10 px |
| Broom sweep | 18 / 8 / 26 | 18 / 180 | 52, 30, 12 | knockdown, 6 px |
| Item throw | 6 / 1 / 14 | by item | | |
| Chair heave | 16 / 1 / 22 | by item | | |

For comparison: punch is 4 / 5 / 12, 10 HP, reach 32; kick 7 / 6 / 16, 15 HP, reach 42.

| Value | Setting |
| --- | --- |
| Lifetime from first pickup | 900 ticks (15 s) |
| Blink warning | 180 ticks (3 s) |
| Ground despawn, never picked up | 1800 ticks (30 s) |
| Dropper cannot retake | 150 ticks (2.5 s) |
| Pickup reach (x, depth) | 14, 10 px |
| Spawning | every 600 ticks, at most 3 unbroken (stage items count), 3 points per arena |

Spawn order, repeated from the start:

| Arena | Items | Spawn points (x, depth), in order | On the stage from the start |
| --- | --- | --- | --- |
| Station | bottle, racket, umbrella | (110, 190), (274, 138), (192, 176) | racket (192, 166) |
| Työväentalo | chair, bottle, broom | as the station | chair (192, 166) |
| Koulun piha | racket, chair, broom | (110, 196), (274, 144), (192, 150) | racket (150, 132), chair (234, 132) |
| Sokeritehdas | crate, broom, bottle | (110, 190), (274, 160), (192, 196) | crate (192, 170) |
| Mesku | bottle, umbrella, racket, crate | (120, 140), (264, 188), (192, 138) | bottles (128, 166), (256, 166) |
| K-kauppa | crate, bottle, broom | (120, 188), (264, 188), (192, 196) | crate (192, 166) |

## Stage items

- They lie there from the countdown on, once per match: a new wave adds none.
- The 30 s ground timer starts when the fight starts. From then on they follow the rules above.
- No fighter starts within pickup reach of one.
- Every place is inside the shrinking zone until its fifth stage, and K-kauppa's are below the shelf's band.
- A state created straight into `fighting` (tests, benchmarks) has none.

## Bots

Bots walk to a nearby item when nothing is attackable. With a weapon they stop at its own distance, strike with it or
kick up close, and throw it only when its time is nearly up. With a throwable they kick up close and throw with punch
when the target is inside that item's range. They do not try to guard or dodge a throw's wind-up.

## Balance

Measured with bots on 2026-12-24 (`tests/itemBalance.ts`; CI guards a small sample in
`tests/item-balance.test.ts`). Nothing here has been playtested by people.

**Always armed against never armed**, one against one, 360 matches per item (three modes, four arenas, both slots).
This is far more than a match offers, so it shows an item at its strongest.

| Item | Armed side's share of decided matches | Share of all hits it landed |
| --- | --- | --- |
| Racket | 61 % | 48 % |
| Broom | 59 % | 48 % |
| Umbrella | 42 % | 49 % |
| Milk crate | 34 % | 47 % |
| Chair | 20 % | 31 % |
| Bottle | 8 % | 35 % |

No item beats the racket. Throwables do badly here because a bot holding one forever never punches. With the first
values (22 ticks of heave, stopped by any hit) the chair won 0 of 72.

**Ordinary matches**, four bots, 30 seeds in each arena: nominal item damage per pickup was racket 15, chair 11,
crate 11, broom 10, bottle 8 and umbrella 7.

## Presentation

Every item is drawn in the item sheet (`scripts/art/items.mjs`: held, spin, ground, break). The racket swing and the
broom sweep use the `swing` frames of a fighter sheet, throws and the chair's heave the `throw` frames; a fighter
without them shows the punch. The umbrella's poke uses the punch frames and points the umbrella straight ahead. The
new sounds (`umbrella-hit`, `broom-hit`, `chair-crash`, `crate-clatter`) are synthesizer definitions too.

An item whose time runs out, on the floor or in the hand, leaves a short puff (`vanish` in the same sheet) and plays
`item-expire`. A swing hit, and a thrown racket ending its flight, play `racket-hit`. Both sounds are original
synthesizer definitions in `audioAssets.ts` (no samples), released as in [LICENSE-ASSETS](../LICENSE-ASSETS).

The key hint shows while an item is in a fight. It sits in the bottom corner of the game, below the fighters (between the
HUD and the canvas on narrow screens), so it takes no row in the scoreboard.

## Snapshot

Objects may carry `expiresAt`, `blockedFor` and `blockedUntil`; `kind` is one of the six above; fighters may report the
moves `swing`, `poke`, `sweep`, `toss` and `heave`, and a hit event `swing`, `poke`, `sweep` or `throw`. Server and
clients must run the same version, as before.

## Not in this slice

- A spawn interval per arena: every arena uses 600 ticks.
- Balance: nothing here has been playtested by people.
