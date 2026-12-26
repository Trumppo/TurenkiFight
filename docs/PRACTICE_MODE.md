# Practice mode (PRACTICE-MODE)

Owner approval 2026-12-26. Local only: the online game, the protocol and the match
simulation are unchanged.

**PRACTICE** in the local lobby starts P1 against one opponent (P2) on the chosen
arena, with the fighters chosen on the P1 and P2 cards. Leaving returns to the
lobby with the seats it was started from.

## Rules

- No time limit, no score, no results and no countdown.
- Health is full again 1.5 s after the last damage, and at once below 40, so
  nobody is knocked out.
- The guard's cooldown is dropped. Its active time and recovery are as in a match.
- The player's special move ([SPECIAL_MOVES.md](SPECIAL_MOVES.md)) is ready
  again at once, so it can be repeated as soon as it ends. A bot opponent keeps
  the 8 s recharge, as in a match. A whistle daze has no immunity after it.
- The opponent **stands** (faces the player and does nothing), **blocks** (a guard
  that does not end; a throw still gets through) or is a **bot** at the lobby's
  bot level.
- No items appear on their own. A chosen item is put at the player's feet, never
  times out and is replaced 1 s after it is thrown away.
- The arena events option of the lobby applies.

## Controls

The panel under the match has the same choices as the keys, and the move list with
the keyboard player's current bindings and the gamepad buttons, including the
special move of the costume worn. Every connected
gamepad drives the player.

| Action | Keyboard | Gamepad |
| --- | --- | --- |
| Next opponent | B | LB |
| Next item | V | RB |
| Restart from the marks | Enter | Start |
| Back to the lobby | Esc or RESET | View |
| Pause | P | HUD button |

## Code

- `src/game/simulation/practice.ts`: headless rules wrapped around `step`.
- `src/game/presentation/practicePanel.ts`: the panel; a new move is one row in
  `practiceMoves`, and a new cooldown is cleared in `stepPractice`.

## Limitations

- In a window about 540 px high or lower, the panel is below the match and needs a
  scroll.
- There are no damage or frame read-outs.