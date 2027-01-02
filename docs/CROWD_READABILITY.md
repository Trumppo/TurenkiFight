# Crowd readability: fading numberplates (CROWD-READABILITY)

**Status:** implemented on `graphics/crowd-readability-fade` for owner review. Owner idea, 2027-01-02, with plate separation added on owner request. Presentation only: no simulation, protocol or balance change. Not accepted as a milestone; the owner decides after looking at the comparison material.

## Problem

In an eight-fighter pile the floating numberplates (P1 to P8) sit on top of each other and of other fighters, so a player cannot find their own fighter. See [CURRENT_STATUS](CURRENT_STATUS.md): eight fighters were recorded as hard to read in a crowd.

## Rule

- **Coverage** is the share (0 to 1) of a plate's area covered by other plates and by other fighters' bodies, summed and clamped. A body is a box from the feet: 24 by 50 logical px standing, 40 by 16 px lying. The plate is 18 by 14 px.
- **Alpha target:** 1 while coverage is below 0.2. It then eases (smoothstep) to the floor at coverage 0.8.
- **Floors:** human plates 0.85, bot plates 0.4, so bots fade further. The floor keeps the number findable. The human floor was 0.6 in the first version; the owner approved the look on 2027-01-02 with 0.85 ([decision record](GAME_DESIGN_DECISIONS.md)).
- **Own plate (online only):** always 1 and drawn above the other plates (depth 1000010/1000011).
- **Team-mode plates:** always 1. A team's colour and shape are its only cue, and the team numberplate tests (`teamMarks.spec.ts`) measure that colour. Team plates still count as cover for the others. Owner decision to confirm: this leaves team modes without the fade.
- **Smoothing:** only the alpha eases: exponential with a 120 ms time constant on the game clock, so a plate fades rather than flickers. Reduced motion sets the alpha at once, with no tween. Positions are not eased (see Separation).
- **Respawn:** a fighter that comes back from a knock-out or from waiting to respawn is shown in full for 1.5 s, then the crowd rule applies again.
- **Foot rings** (`fighterFootRing.ts`) are not faded, so a fighter stays identifiable when its plate fades.
- **Online name tags** follow the alpha of their plate.

## Separation

Plates that would overlap are moved apart (`plateSeparation.ts`, pure, unit-tested):

- A lying plate (its fighter knocked down, KO, eliminated or out) is placed first and keeps its anchor whenever that spot is clear. Standing plates move around it. When a fighter goes down, the plates around it change at once; there is no position easing.
- Standing plates are placed one at a time in slot order (P1 first, whatever order they arrive in). Each takes the nearest whole-pixel spot, searched within 28 px of its anchor, that is clear of the plates already placed and inside the field. A denser crowd falls back to the nearest clear spot in the whole field.
- The field is the canvas (384x216 logical) below the 35 px HUD band, with a 1 px margin. A plate needs a 1 px gap to its neighbours.
- Stable: a fighter's plate moves in whole-pixel steps, and a plate that is already clear stays on its anchor. The fixed slot order means plates do not swap sides as fighters pass.
- The fade is still measured on the anchors (where each fighter's plate belongs), so it reports crowding even after a plate has moved.
- Positions are not eased. A plate is drawn where this frame's separation puts it, so it never trails its fighter and never overlaps another plate in a frame. A covered plate keeps its previous side while that spot is still clear (hysteresis), and an uncovered plate sits on its anchor. Plates do change at once when a fighter's cover changes; smoothing that without overlap is a possible follow-up.
- Depth: bot plates lowest, human plates above them (1000002/1000003), the online viewer's plate topmost (1000010/1000011).
- Team-mode plates move apart too; only their alpha stays at 1.

Measured in unit tests (random crowds of eight, feet in the arena's band): no overlap in 300 trials; 90th percentile offset at most 16 px. Fixed layouts: 2, 4 and 8 fighters at most 15 px (two plates on one spot).

Both the local scene (`StationScene`) and the online scene (`OnlineScene`) use the same `CrowdPlateFader` in `crowdPlates.ts`, which has no Phaser import. Both place the plates in `applyCrowdPlates`, after every fighter is known.

## Limits and evidence

- Body boxes approximate the art; they are not pixel masks.
- The eight-fighter pile in the tests reaches a coverage of about 0.64, which gives alphas of about 0.5 (bot) to 0.88 (human). Whether that reads as "see-through" enough is the owner's call; the floors and the fade start/end are single constants in `crowdPlates.ts`.
- The online browser test sets the viewer id on the controller (`playerIdValue`) because no server runs in the test. The real seat path is covered by the existing online specs, not by this one.
- The logical width is 384 px and positions clamp at its edges, so plates there pile up. A test layout must keep fighters inside that width.
- Humans have not playtested the result. No measurement has been made.
- Comparison PNGs and the approach frame sequence were captured on the CI worker (not in the repository) and kept in the owner's local evidence folder. The worker runs against pushed commits only. Evidence: `before-*` (origin/main 8fbdcf8, no fade, no separation), `after-*` and `nofade-*` (fade only, before separation), `sep-after-*` (fade and separation) and `sep-nofade-*` (separation only; the fade is switched off by wrapping `applyCrowdPlates`, so positions stay as they are).
- The eight-plate pile from the comparison: before, P1 to P4 are hidden under P5 to P8; with separation all eight are legible in two rows (P5 to P8 above P1 to P4).
- The browser spec cannot import `viewport.ts` or `plateSeparation.ts` (the browser runner has no Vite environment), so it mirrors the constants it needs.
- Known limitation: no browser test of team-mode separation with two crowded teams; the team numberplate tests check colour only.
- `onlineFighterArt.spec.ts` pins a KO plate to its sheet anchor. The anchor still holds under separation, because the KO plate is a priority plate. The assertion is the original one again: positions are no longer eased, so the plate is already on its anchor when it is read.
