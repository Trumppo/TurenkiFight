# Items and animation plan

**Date:** 2026-12-24. Owner request: items on the stage (bottles, tennis rackets and more), some swung and some thrown, and the new pixel art must support them. Plan only; nothing here is implemented by this document.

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

## Proposed rules for I4 and I5 (designer proposal, tune in playtest)

- One item per fighter. `grab` picks up, or throws what is held.
- With a melee item held, punch becomes the swing: longer reach, more damage, slightly slower. Kick is unchanged.
- The racket breaks after 5 hits. A knockout drops the item.
- Items are fictionalised, with no brands.

## Acceptance

- The item sits in the hand in every pose and both facings, locally and online.
- Holding, throwing and swinging are readable at 640x360.
- I1-I3 change no simulation state or hashes. I4-I5 are deterministic, with snapshot compatibility documented.
- A missing or broken sheet falls back to the earlier art.
