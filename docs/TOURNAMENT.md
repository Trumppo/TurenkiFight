# Tournament rules (TOURNAMENT-RULES)

**EHDOTUS / PROTOTYYPPI.** The owner approved the direction and trying it, not the format or any value below.
The module is `src/game/simulation/tournament.ts`. **A tournament cannot be played in the game:** there is no UI,
saving, network play or match runner, and nothing calls the module yet. Merging is not acceptance.

## Proposed format

- Single elimination, two players per bout, one bout at a time: round by round, in bracket order.
- 3-8 entrants. The bracket is the smallest of 4 and 8 that holds them. Four and eight play without byes.
- A drawn bout is played again, without limit. The winner of the final is the champion. No third-place bout.
- An entrant is any non-empty string that is unique in the tournament. It is not a fighter slot (`P1`...): the
  caller seats the two players of each bout.
- Mode, arena, costumes, match length and bots are not part of the tournament. The caller chooses them.

### Byes

With fewer entrants than places, the missing places are byes. Each goes to a different first-round bout, so no
bout is empty. A bye is won at creation and is never started.

| Entrants | Bracket | First-round bouts with a bye (0-based) | Bouts played |
| --- | --- | --- | --- |
| 3 | 4 | 0 | 2 |
| 4 | 4 | - | 3 |
| 5 | 8 | 0, 2, 1 | 4 |
| 6 | 8 | 0, 2 | 5 |
| 7 | 8 | 0 | 6 |
| 8 | 8 | - | 7 |

## The draw

`newTournament(identity, entrants, seed)` sorts the ids by code unit (not by locale) and shuffles them with a
32-bit generator (Mulberry32) from `seed`, an integer from 0 to 4294967295. The same entrants and seed give the
same bracket in any process, whatever order they were listed in. The caller chooses the seed: the module reads no
clock and calls no random source. The draw is **not cryptographic** and is no defence against someone who picks or
guesses the seed.

## The tournament is a value, the rules are a reducer

Everything the tournament knows is in `TournamentState`, plain JSON data. Returned values are frozen, arguments are
not changed, and the module keeps no memory of its own.

| Field | Meaning |
| --- | --- |
| `tournamentId`, `generation` | which tournament; chosen by the caller |
| `version` | raised by every applied transition |
| `seed` | what the bracket was drawn with |
| `rounds` | the bracket: `players`, `bye` and `winner` of every bout; `null` is a place not yet decided |
| `current` | `{ round, match }` of the bout to play, or `null` when the tournament is over |
| `attempts`, `activeAttempt` | bouts started, and the one whose result is accepted (or null) |
| `results` | the attempts already used, draws included |
| `champion` | the winner of the final, or `null` |

```ts
let current = newTournament({ tournamentId, generation }, ['ada', 'bo', 'cy', 'dee'], seed);
current = startTournamentMatch(current, current).tournament;   // 2nd argument: the value the players acted on
const match = tournamentMatch(current)!;                        // ticket and the two players
// ... the caller runs the bout ...
current = recordTournamentMatch(current, {
  ticket: match.ticket, result: { kind: 'win', winner: match.players[0] },   // or { kind: 'draw' }
}).tournament;
```

Each transition returns `{ applied, tournament }`, with `reason` on a refusal. A refusal returns the very value it
was given. It is a compare-and-swap: `seen` must name this tournament, generation and version; a ticket also the
current round and bout and the running attempt. `newTournament` throws on unplayable data.

| Reason | When |
| --- | --- |
| `wrong-tournament`, `wrong-generation` | another tournament, or a restarted one |
| `stale-version` | a duplicate, late or abandoned report, or a repeated start |
| `completed` | there is already a champion |
| `wrong-bout`, `wrong-attempt` | not the current bout or the running attempt |
| `invalid-result` | neither a win nor a draw |
| `invalid-winner` | the winner is not one of the bout's two players |

Starting again while a bout is running abandons it; the old ticket is then refused.

## What a caller must do

- **Keep one current value and always pass that one in**, reading and writing it in the same synchronous step.
  The reducer is pure, so applying a report to an old value gives that old value's successor again.
- **Give every new tournament its own `(tournamentId, generation)`.** Two with the same pair cannot be told apart.

## Turning a match into a result

The module takes an explicit result and never reads a `GameState`. For a two-fighter Score Brawl or Last Man
Standing match the existing result rules are enough:

```ts
const seats = ['P1', 'P2'];                                     // P1 is match.players[0]
const side = matchWinnerSide(mode, reason, rankedWinner(rankMatch(finished, events), events));
const result = side === null
  ? { kind: 'draw' } : { kind: 'win', winner: match.players[seats.indexOf(side)] };
```

`finished` is the ended match, `events` every event collected during it and `reason` that of `MatchEnded`. The
tests run this on one-tick endings made by `step` for both modes. Deathmatch and Wave have not been considered.
That the reported match was the started one is the caller's responsibility.

## What it does not protect against

The checks catch a caller's mistakes, not a hostile caller. Nothing proves that a bout was played or that the
reported winner won it, and a value edited or written by hand, or restored from storage, is not validated.

## Open for the owner

- Whether single elimination is the wanted format, and whether 3-8 entrants with byes is.
- Endless replay of a draw, or a tie-break after some number of draws.
- The mode, arena and match length of a bout, and whether bots can enter.
- Withdrawals and forfeits: there are none. A UI would need a rule before offering one.
