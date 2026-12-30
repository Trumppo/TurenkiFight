# Impact effects (IMPACT-EFFECTS)

Heavier-looking hits, presentation only. The simulation, the protocol and the sounds are unchanged; the effects read the same events and fighter state in local and online matches.

## What is shown

| Moment | Burst | Shake (length / strength) | Flash |
| --- | --- | --- | --- |
| Punch, poke | small cream shards | 32 ms / 0.0015 (as before) | none |
| Kick, racket swing | orange shards | 60 ms / 0.0025 | none |
| Jumpkick, sweep, thrown item or standing throw | red-orange shards and a ring | 100 ms / 0.0045 | 0.14 |
| Knockout | large gold burst, ring and dust | 140 ms / 0.007 (as before) | 0.22 |
| Thrown body landing | dust | 110 ms / 0.005 | none |
| Boss lands a hit | violet shards and a ring | 30 % longer and stronger | at least 0.12, none for a punch |
| Boss takes a hit | steel-blue sparks | by weight | by weight |
| Boss knocked out | large steel and gold burst, wide dust | 260 ms / 0.01 | 0.22 |
| Boss walks into the fight | wide dust | 220 ms / 0.006 | none |

A fighter floored by a knockdown raises dust when the body reaches the floor, and a throw kicks up dust at the release. A weaker shake never cuts a stronger one short. The arena hazard shake is unchanged in strength.

## Block mark (FEEL-BLOCK-FEEDBACK)

A guarded strike or thrown item puts a small cold-blue pixel shield in front of the fighter who blocked, for 280 ms. It has no shake and no flash, and it is not one of the hit bursts. There is at most one per fighter and eight at once; a new block takes the place of the old one.

It is read from the observed state, not from an event, because a block raises none:

- **Strike:** an attack lists a guarding fighter in its hit list, and nothing shows that they were hurt. A repeating special that strikes a guard again marks it again.
- **Thrown item:** an item disappears where its flight reaches a guarding fighter. This works at the arena edge too, where a block pushes nothing.

No movement of the guarding fighter is read, so the smoothed positions of an online view cannot make a mark.

## Setting

The **FX** button beside the audio controls steps through three levels and is remembered in the browser (`localStorage` key `turenkifight.effects`). It is reachable with Tab and pressed with Enter or Space.

| Level | Bursts and dust | Shake | Flash |
| --- | --- | --- | --- |
| FX FULL (default) | full | full | yes |
| FX LOW | half the pieces, no rings | half strength | none |
| FX OFF | a still hit dot and knockout ring only | none | none |

The block mark shows at every level: with two moving glints on FX FULL, without them on FX LOW, and as a still shield on FX OFF.

`prefers-reduced-motion: reduce` behaves like FX OFF whatever the button says.

## Flashing

The screen flash is one translucent overlay that fades out in 120 ms. Its opacity is at most 0.22 and it cannot start again for 500 ms, so there are at most two a second. It never blinks on and off. The existing hit tint on a fighter sprite is unchanged.

## Code

- `src/game/presentation/impactEffects.ts`: weights, burst and shake values, flash limit.
- `src/game/presentation/combatFeedback.ts`: the live effects and their drawing.
- `src/game/presentation/effectsSettings.ts`: the level, its storage and its button.
- `src/game/presentation/audio/combatCues.ts`: `blockedFighters`, the reading of a block.
- Tests: `tests/impact-effects.test.ts`, `tests/browser/impact-effects.spec.ts`.

## Limitations

- A server that sends no event batches gives no move for a hit seen only as lost health; its burst is sized by the damage.
- **Online, a blocked thrown item shows no mark** when the server sends event batches, as the current one does: the online scene then gives the effects the fighters and events only, not the items. Blocked strikes are marked online. The block sound is unchanged.
- A block is not marked if the same fighter was also hurt before the next snapshot, or after more than half a second without one. Rarely, this hides a real block; it was not measured on a real network.
- The block sound is read by its own, older rule. A blocked item at the arena edge shows a mark locally but makes no sound.
- The feel has not been judged by players; the values above are a first pass.

## Screenshots

Before (main `c4c80c8`) on the left, after on the right.

![Hits, knockout and dust](screenshots/impact-effects/hits.png)

![Boss](screenshots/impact-effects/boss.png)

![FX button in the header](screenshots/impact-effects/header.png)
