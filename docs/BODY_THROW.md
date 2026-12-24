# Picking up and throwing a downed fighter (slice 2)

Implements the grounded-throw part of [GAME_DESIGN_DECISIONS.md](GAME_DESIGN_DECISIONS.md), following [KNOCKDOWN.md](KNOCKDOWN.md). Values are provisional until playtested; all are in `src/game/simulation/bodyThrow.ts`.

## How it plays

Stand next to a knocked down opponent, facing them, with free hands, and press **punch and kick together**. The rest runs by itself:

| Stage | Ticks | What happens |
| --- | --- | --- |
| Pickup | 24 (0.4 s) | Both on the floor. Any hit on the thrower stops it; if the body gets up first, it fails. |
| Carry | 18 (0.3 s) | The body is overhead. Left/right turns the thrower to aim. A hit drops the body. |
| Flight | about 19 | 4 px per tick from 30 px up, about 75 px. |
| Recovery | 16 | The thrower cannot act yet. |

- **Input:** the second button may follow the first by up to 4 ticks (`THROW_CHORD_TICKS`), while that strike is still winding up and the first button is still held. A standing opponent in reach is thrown instead ([STANDING_THROW_GUARD.md](STANDING_THROW_GUARD.md)); with neither, the buttons attack as before, so there is no added delay. Keyboard and gamepad use the ordinary punch and kick buttons.
- **Reach:** 22 px ahead, 12 px in depth.
- **No damage:** pickup, carry, flight, landing and collisions cost no HP and give no score, frag or damage statistic.
- **Collisions:** a flying body knocks down every standing opponent of the thrower it passes through. They do not fly. Protected, downed and knocked out fighters are passed over.
- **The body** stays knocked down until it lands, so it takes no damage, cannot act and cannot recover in mid-air. It then lies 72 ticks and gets up with the usual 30 ticks of protection.
- **Regrab protection:** for 180 ticks (3 s) after landing the thrown fighter cannot be picked up again, even if knocked down again. A collision victim can be.
- **Not allowed:** knocked out bodies, teammates, fighters still in the air, and any throw while holding an item.
- **Bots** sometimes walk to a nearby downed opponent, pick them up and aim at a standing one.

Not included here: the standing throw and guard (slice 3, [STANDING_THROW_GUARD.md](STANDING_THROW_GUARD.md)) and the new item rules.

## Bottle throw arc

The bottle left the hand at knee height and looked like it was rolling. It now starts at 26 px (was 12) with upward speed 1.5 (was 2), peaking at about 30 px, and the hit height is 32 px (was 24) so the whole arc hits a standing fighter. The range is about 54 px (was 51). Tests: `tests/bottle-arc.test.ts`.

## Snapshot and protocol compatibility

- New optional fighter fields: `throwFrames`, `throwTarget`, `carriedBy`, `thrownBy`, `thrownVx`, `grabImmunity`. All are omitted when unused, so such snapshots keep their previous bytes; `SNAPSHOT_VERSION` and the message protocol stay at 1.
- The decoder rejects a pickup or carry whose two ends disagree.
- A build without this change rejects a snapshot that carries any of the fields. Server and pages must come from the same build.
- The rules changed, so recordings with a chord next to a downed fighter or a bottle throw replay differently.

## Presentation

`knockdownTag` and `knockdownProgress` (in `knockdownPose.ts`) name the animation and how far it has run, all from the state:

| Rule stage | Thrower | Body |
| --- | --- | --- |
| Pickup, first half | `grab` | `down`, stars |
| Pickup, second half | `lift`, first third (crouched) | `down`, stars |
| Carry | rest of `lift`, then the first half of `throw-body` in the last 6 ticks | `carried`, in the hands |
| Recovery | second half of `throw-body` | `thrown`, then `down` |

- The carried body's `grip` is placed on the thrower frame's `carry` anchor, turned by its angle, mirrored with the thrower and drawn behind them. The simulation position stays at `CARRY_Z`; only the drawing moves.
- All eight fighters use their sheet art, with per-look `carry` and `grip` anchors. The code-drawn fallback has its own reach, lift and throw poses and carries the lying KO frame. The pictures below predate the P2-P8 sheets.
- While the body is overhead the thrower's slot tag steps 34 px back so it does not cover the body.
- The body is drawn facing as its thrower does from the lift until it is up again. Drawing only; the state's `facing` is untouched.

![Body throw in the game](art/body-throw/in-game.png)

Real game renders (local and online draw the same pixels): P1 throwing P2, then P2 throwing P1, with P3 as the bystander.

![Body throw in the work hall](art/body-throw/in-game-tyovaentalo.png)

The same throws in the work hall arena.
