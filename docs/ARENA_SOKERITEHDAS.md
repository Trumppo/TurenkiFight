# Turengin sokeritehdas arena

Task `ARENA-SOKERITEHDAS`, requested by the owner on 2027-01-01. Sixth selectable arena, id
`sokeritehdas`; pick it in the local lobby, in the online room settings, or with `?arena=sokeritehdas`.

**The art is a hand-placed redraw**, not traced from a photograph: a tall brick chimney, a pale factory in
several parts, silos, a lattice beet hopper and the railway along the back edge of the fighting area. The
backdrop is `public/assets/sokeritehdas/backdrop.png`, built from
[docs/visual/references/turenki-sokeritehdas/](visual/references/turenki-sokeritehdas/README.md) (`layout.tmj`).
The wagons are `public/assets/hazards/beet-wagons.png`, drawn by `renderBeetWagons()` in
`scripts/art/hazards.mjs`: a shunting engine facing left and three loaded beet wagons. The rails lie on rows
126 and 131; the wagons stand on the upper rail. Apart from the rails, the lane (rows 124-150) is plain yard so
the marking reads. The reference pictures have no usage licence and are not committed; do not trace them.

Art pixels scale by 0.6 onto the 384-wide logical world, so the backdrop's back track (art rows 210 and 215)
is world rows 126 and 131, where the wagons stand.

## Rules

No mode rule of its own.

- **Items:** milk crate, broom and bottle, all existing kinds. A crate lies out at the start.
- **Event:** a shunting engine pushes sugar beet wagons along the back track. Band `y` 124-150, cycle
  32.5 s, warning 4 s, danger 3 s, 2 HP every 18 ticks, so 20 HP for a fighter who never leaves. It uses
  the hazard band of [the other events](ARENA_EVENTS.md) and the same lobby switch. The warning is a
  new synthesized whistle; the pass and leaving sounds are the station train's.

## Not included

The daily challenge (version 1 is frozen; adding the arena needs a version 2), the campaign and the
balance and bot measurement lists are unchanged.

**Compatibility.** The id is a new value of the existing `arena` field; the protocol version is
unchanged. A client or server built before this arena rejects a room or snapshot that names it, so host
and players need the same build.
