# Standing throw and guard (combat slice 3)

Implements the third slice of the approved design in [GAME_DESIGN_DECISIONS.md](GAME_DESIGN_DECISIONS.md). The numbers were chosen by the implementer and are open to playtest tuning; they are data in `src/game/simulation/closeCombat.ts`.

## How to play

| Move | Keyboard P1 | Keyboard P2 | Gamepad |
| --- | --- | --- | --- |
| Standing throw | F + G | L + J | X + B |
| Guard | F + Space | L + K | X + A |

Kick and jump together is the third chord, the costume's special move ([SPECIAL_MOVES.md](SPECIAL_MOVES.md)).

No new button. The two buttons are pressed together, or the second follows within 4 ticks (67 ms) while the first is still held.

## Standing throw

- Free hands only; an item in hand rules it out.
- The opponent must be standing on the floor, in front, within 22 px sideways and 12 px in depth (the same reach as lifting a body). Without one the buttons attack as before. A standing opponent in reach comes before a downed body.
- **Startup 8 ticks.** The thrower is rooted and any hit cancels the throw. Punch (4) and kick (7) both start faster.
- On the last startup tick the grip needs the opponent still standing in reach; walking or jumping away makes it miss. Guarding does not help.
- **Connect:** 5 HP (a punch is 10), 50 points, then the opponent flies about 48 px and is knocked down. The flying body knocks down bystanders without damage, exactly like a thrown downed body. After landing the usual 3 s regrab immunity applies.
- **Recovery 18 ticks**, hit or miss.
- Two fighters who grip each other on the same tick bounce off: nobody is thrown, both recover.
- A lethal grip is an ordinary knockout, without a flight.

## Guard

- **Active 24 ticks (0.4 s)**, then **recovery 10 ticks** (open and rooted), then **cooldown 30 ticks** (free to move and attack, no new guard). One press runs the whole clock, so holding the buttons does not extend it: at most 24 of every 64 ticks can be guarded.
- Works from every direction, whatever the fighter faces.
- Stops punches, kicks, jump kicks and bottles: no HP damage, no knockdown, no points for the attacker, a 3 px push and the normal 3-tick hit stop. A bottle breaks on the guard. A guard works with an item in hand.
- Does **not** stop a standing throw, a thrown body, the shrinking zone or an arena hazard.
- A hit in the recovery keeps the cooldown.

## Input buffering

- The second button cancels what the first one started: a punch still winding up (for both chords) or a kick (throw only), and a jump started up to 4 ticks earlier (guard only). Cancelling a jump puts the fighter back on the floor at once, at most about 19 px down.
- A tapped and released first button is not part of a chord.
- A chord that is not possible (cooldown, stunned, no target) behaves like the two buttons did before.

## Bots

- Guard 20 % of the strikes that are winding up and would reach them.
- Throw a standing opponent nearby: usually (80 %) one that is guarding, sometimes (10 %) any other, judged every 24 ticks.

## Compatibility

- New optional fighter fields `guardFrames`, `grabFrames` and `grabTarget`, omitted when unused. Older snapshots decode unchanged. An older client rejects a snapshot that carries them, so server and clients must be the same version.
- A standing throw reports `HitLanded` with move `throw`, the same as a bottle; no new event type.
- Matches in which the new chords occur replay differently; the pinned replay fingerprints were updated.

## Presentation

The simulation state drives the tags `guard`, `grab` and `throw-body`. Sheet fighters use their own frames for them; the code-drawn fighters have their own arm poses. A blocked strike has no event, so it has no sound of its own yet.
