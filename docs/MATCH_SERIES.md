# Match series (WP3)

A room or the local lobby can play a series of matches with a running score: **single match** (default), **best of 3**
or **best of 5**. The simulation knows nothing about it: a match plays the same whether or not it belongs to a series,
and a single-match room sends the same bytes as before.

## Rules

- A side takes the series with a majority of its length in wins: 2 of 3, 3 of 5.
- A drawn match gives nobody a win, so a series can take more matches than its length.
- Free-for-all modes count wins per player slot. With many fighters a best of 3 can take up to nine decisive matches.
- Wave is co-op, so the sides are **players** (the waves were cleared) and **enemies** (they were not).
- After a decided series the next match opens a new one. Returning to the lobby (RESET locally, TAKAISIN AULAAN
  online) ends the series.

## What players see

- A HUD line: length, the match being played and the score.
- The result card: the score after the match. The last match names the series champion, with their fighter and a
  gold card. A wave series that the enemies take is reported without celebration.
- Online the rematch button reads SEURAAVA OTTELU during a series and UUSI SARJA after it.

## Online

The room creator chooses the length when creating the room or in the lobby; a change takes READY back. The server
keeps the score.

- `roomConfig.seriesLength` and `lobby-state.seriesLength`: 3 or 5, omitted for a single match.
- `series` message: `length`, `played`, `standings` (`id`, `wins`) and `winner`. Sent when a match starts, before
  `match-end` and to a player who joins or rejoins.
- A seat's wins stay while it is empty and for the same player (same rejoin token). Someone else on that seat,
  a bot included, starts from zero.

Code: `src/game/simulation/series.ts` (rules), `src/game/presentation/seriesText.ts` (texts),
`server/ws/authoritativeWsSession.ts` (score in a room). Tests: `tests/match-series.test.ts`,
`tests/browser/match-series.spec.ts`.

Not included: tournaments or brackets, a score that survives a server restart, a separate fanfare for the champion.
