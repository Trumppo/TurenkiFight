# Turengin sokeritehdas arena

Task `ARENA-SOKERITEHDAS`, requested by the owner on 2027-01-01. Sixth selectable arena, id
`sokeritehdas`; pick it in the local lobby, in the online room settings, or with `?arena=sokeritehdas`.

**The art is a placeholder** (flat backdrop and wagon shapes). Recognisable details for the drawing:
a tall chimney, a pale factory in several parts and railway tracks at the edge of the fighting area.
Reference pictures have no usage licence and are not committed; do not trace them.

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
