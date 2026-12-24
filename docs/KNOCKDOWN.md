# Knockdown and get-up (slice 1)

Implements the knockdown part of [GAME_DESIGN_DECISIONS.md](GAME_DESIGN_DECISIONS.md), owner-approved for implementation on 2026-12-24. Values are provisional until playtested.

## Rules

| Value | Setting | Where |
| --- | --- | --- |
| Moves that knock down | jump kick, thrown item | `KNOCKDOWN_MOVES` |
| Moves that only stagger | punch, kick | `KNOCKDOWN_MOVES` |
| Time on the ground | 72 ticks (1.2 s) | `KNOCKDOWN_TICKS` |
| Protection after standing up | 30 ticks (0.5 s), lost by attacking | `KNOCKDOWN_PROTECTION_TICKS` |

All three are in `src/game/simulation/step.ts`. There is no roll: a surviving target of a listed move always falls.

- The hit keeps its damage, score, hit stop and push. A lethal hit is a knockout, never a knockdown.
- A fighter hit in the air falls first; the 72 ticks count only on the floor and not during hit stop.
- On the ground the fighter cannot move, jump, attack or grab, and takes no damage from attacks, items, the Deathmatch zone or an arena hazard. A thrown item flies over.
- A held item drops where the fighter falls.
- Hits captured on the same tick all land, as with a simultaneous knockout.
- A button held through the knockdown does not fire on standing up.
- Bots send no input while down and go for a standing opponent instead.

Picking up and throwing a downed fighter is in [BODY_THROW.md](BODY_THROW.md). Not included: standing throw, guard, the new item rules.

## Snapshot and protocol compatibility

- `Fighter.downTicks` (1..72) is a new optional field. It is omitted for a standing fighter, so such snapshots keep their previous bytes and `SNAPSHOT_VERSION` and the message protocol stay at 1.
- A build without this change rejects a snapshot that contains `downTicks` (unknown key). The server and the pages must come from the same build, as they do with `npm run serve:lan`.
- The rules changed: a recording with a jump kick or a bottle hit replays differently than before. Pinned replay hashes that contain one were updated.

## Presentation

`knockdownPose.ts` names the state `knockdown` (fall, first 12 ticks or while airborne), `down` and `getup` (last 18 ticks). P1 has art under those tags; a look without it shows the hit, KO and hit frames. Circling stars mark a lying fighter and tell it apart from a knocked out one (see [art/README.md](art/README.md)).
