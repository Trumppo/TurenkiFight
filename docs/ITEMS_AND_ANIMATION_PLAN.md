# Items and animation plan

**Date:** 2026-12-24. Owner request: items on the stage (bottles, tennis rackets and more), some swung and some thrown, and the new pixel art must support them. Plan only; nothing here is implemented by this document.
The state of the item rules and of the items (I4, I5, and the four further items of N5) is in [ITEM_RULES.md](ITEM_RULES.md).

## State on main

- One item, the bottle. `grab` (keyboard `T`, gamepad `LB`) picks it up and a second press throws it (20 damage, breaks). Rules: `step.ts`, ADR 0004.
- Presentation (`objectPresentation.ts`): a code-drawn bottle, held at a fixed offset from the fighter, not at the drawn hand. No pickup, hold or throw pose, no spin in flight, no break effect.
- No melee items. `docs/M12_OBJECTS.md` still says "Not implemented"; the bottle slice is implemented.
- The pixel art pilot (#235) has no item poses or hand positions. Its larger P1 makes the fixed offset likely to miss the hand (not checked in game).

## Steps

| Step | Content | Touches rules? |
| --- | --- | --- |
| I1 Item art contract | Per-frame `hand` anchor (position, angle, in front or behind) in every fighter sheet; item sheet with a `grip` pivot per item; bottle redrawn with held, spinning and breaking frames | No |
| I2 Item poses | Tags `pickup`, `throw`, `swing` on P1; throw and pickup poses are triggered by the item's state change | No |
| I3 Remaining fighters | P2-P8 drawn with the same tags and anchors from the start | No |
| I4 Item types | Data table per item: `throw` or `melee`, damage, reach, timing, durability; protocol and bot support | Yes |
| I5 First melee item | Tennis racket, then further items as data plus art | Yes |

I1 comes before I3 so seven fighters are not redrawn twice. A new item after I5 should need one table row and one sheet row.

## Rules for items (already owner-approved)

[GAME_DESIGN_DECISIONS.md](GAME_DESIGN_DECISIONS.md) (2026-10-30) governs I4 and I5. An earlier proposal here (5-hit racket, `grab` throws) contradicted it and is withdrawn.

- Walking over an item picks it up; there is no pickup button. Exactly one item is carried.
- Punch uses the item, kick stays normal, punch+kick throws the item. A knockdown drops it.
- Items last by time, not hits: provisionally 15 s from first pickup, blinking during the last 3 s. Thrown items disappear on impact.

The implemented bottle differs: it uses a `grab` button (`T`/`LB`) and has no lifetime. I4 has to reconcile this.

## Fighter throws (approved design, not implemented)

- Punch+kick with free hands throws a nearby **standing** fighter: displacement and knockdown rather than large damage.
- A **knocked down** fighter (not KO) lies for about 1.2 s, takes no damage, and can be picked up and thrown. The thrown body knocks down standing fighters; none of this costs HP.
- Punch+jump is a short guard. Attacks interrupt throw startup; throw beats guard.
- Throwing a KO body was not approved (default: no).
- Open: standing throw damage, regrab protection, knockdown duration.

Order: knockdown and get-up first, then throwing a downed fighter, then standing throw and guard. Each is its own deterministic slice with tests.

## Graphics needed for fighter throws

Tags per fighter: `knockdown`, `down`, `getup`, `grab`, `lift`, `throw-body`, `carried`, `thrown`, `guard`. The thrower needs a `carry` anchor for the other fighter, like the `hand` anchor for items. P2-P8 (I3) are drawn only after this list is in the sheet contract and proven on P1.

## Acceptance

- The item sits in the hand in every pose and both facings, locally and online.
- Holding, throwing and swinging are readable at 640x360.
- I1-I3 change no simulation state or hashes. I4-I5 are deterministic, with snapshot compatibility documented.
- A missing or broken sheet falls back to the earlier art.
