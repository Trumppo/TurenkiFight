# Crowd readability: fading numberplates (CROWD-READABILITY)

**Status:** implemented on `graphics/crowd-readability-fade` for owner review. Owner idea, 2027-01-02. Presentation only: no simulation, protocol, balance or plate-position change. Not accepted as a milestone; the owner decides after looking at the comparison material.

## Problem

In an eight-fighter pile the floating numberplates (P1 to P8) sit on top of each other and of other fighters, so a player cannot find their own fighter. See [CURRENT_STATUS](CURRENT_STATUS.md): eight fighters were recorded as hard to read in a crowd.

## Rule

- **Coverage** is the share (0 to 1) of a plate's area covered by other plates and by other fighters' bodies, summed and clamped. A body is a box from the feet: 24 by 50 logical px standing, 40 by 16 px lying. The plate is 18 by 14 px.
- **Alpha target:** 1 while coverage is below 0.2. It then eases (smoothstep) to the floor at coverage 0.8.
- **Floors:** human plates 0.6, bot plates 0.4, so bots fade further. The floor keeps the number findable.
- **Own plate (online only):** always 1 and drawn above the other plates (depth 1000010/1000011).
- **Team-mode plates:** always 1. A team's colour and shape are its only cue, and the team numberplate tests (`teamMarks.spec.ts`) measure that colour. Team plates still count as cover for the others. Owner decision to confirm: this leaves team modes without the fade.
- **Smoothing:** exponential with a 120 ms time constant on the game clock, so a plate eases rather than flickers. Reduced motion sets the value at once, with no tween.
- **Respawn:** a fighter that comes back from a knock-out or from waiting to respawn is shown in full for 1.5 s, then the crowd rule applies again.
- **Foot rings** (`fighterFootRing.ts`) are not faded, so a fighter stays identifiable when its plate fades.
- **Online name tags** follow the alpha of their plate.

Both the local scene (`StationScene`) and the online scene (`OnlineScene`) use the same `CrowdPlateFader` in `crowdPlates.ts`, which has no Phaser import.

## Limits and evidence

- Body boxes approximate the art; they are not pixel masks.
- The eight-fighter pile in the tests reaches a coverage of about 0.64, which gives alphas of about 0.5 (bot) to 0.67 (human). Whether that reads as "see-through" enough is the owner's call; the floors and the fade start/end are single constants in `crowdPlates.ts`.
- The online browser test sets the viewer id on the controller (`playerIdValue`) because no server runs in the test. The real seat path is covered by the existing online specs, not by this one.
- The logical width is 384 px and positions clamp at its edges, so plates there pile up. A test layout must keep fighters inside that width.
- Humans have not playtested the result. No measurement has been made.
- Comparison PNGs and the approach frame sequence were captured on the CI worker (not in the repository) and kept in the owner's local evidence folder. The worker runs against pushed commits only.
