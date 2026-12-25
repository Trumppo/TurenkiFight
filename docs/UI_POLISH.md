# UI-POLISH: grouped lobbies, couch controls and the online celebration (WP6)

Presentation only. The simulation, protocol and sounds are unchanged.

## Lobbies

The local lobby, the online join form and the online room lobby share one pixel style (plum, cream and amber,
as on the title screen) and the same groups:

| Group | Settings |
| --- | --- |
| Match | mode, arena, length, series |
| Fighters | players, bots, bot level |
| Chaos | items, arena events |

The online join form has a **Room** group for create or join, server, room code and slot. When joining, the
groups that only the creator decides are hidden. The local mode choice is in the lobby and returns to the HUD
for the match. The fighter and its type are chosen on the player cards.

## Controls

| Where | Keyboard | Gamepad |
| --- | --- | --- |
| Local lobby | Tab, or ↑/↓ from the game; ↑/↓ select, ←/→ change, Enter or Space choose, Esc back | D-pad or stick select and change, A choose, B back, LB/RB own fighter, View join, Start start |
| Online form and room lobby | native form keys | D-pad or stick select and change, A choose, B back, Start READY / HOST START |

A control used with the mouse gives the keyboard back, so Enter still starts the match. Choosing another arena
reloads the page as before; after a keyboard or gamepad choice the lobby opens again on the same field.

## Online result card

It now has the local card's flourish: the title pop, pixel burst, rising places and player colours, once per
finished match, ended early by any key or click and off with reduced motion. On a short window the link details
are hidden and the card is scrolled into view.

## Screenshots

`docs/screenshots/ui-polish/before-*` and `after-*`, at 640×360 and 1280×720.

## Not included

- Sounds: the owner has not chosen them yet.
- The title menu, the in-match HUD and the local result card keep their look.
- The lobby does not fit a 1280×720 window without scrolling (it did not before either); START MATCH is the
  first row under the arena.
- No physical gamepad was tried; the tests drive a stand-in for `navigator.getGamepads`.
