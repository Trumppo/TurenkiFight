# Campaign prototype (CAMPAIGN-CORE)

**Status:** rules in `src/game/simulation/campaign.ts` (CAMPAIGN-CORE) and a local trial UI (CAMPAIGN-LOCAL-UI),
marked **KOKEILU** in the game. There is no saving, network play or story. The stages, their order and opponents
are a **designer proposal** that the owner has not approved, and no person has test-played the campaign. Merging is
not acceptance.

## Stages

| # | Id | Arena | Mode | Opponents | Won when (the mode's own rule) |
| --- | --- | --- | --- | --- | --- |
| 1 | `station` | station | Score Brawl | 2 bots | P1 alone has the top place (score, KOs, fewest hits taken) |
| 2 | `mesku` | Mesku | Last Man Standing | 2 bots | P1 is the last one standing, or alone best when time runs out |
| 3 | `schoolyard` | school yard | Wave with the boss | 2 enemy slots | all three waves are cleared |

The player is `P1`; in wave mode P1 is the `players` team and the bots are the `enemies`. Every match has the
two-minute clock, normal bots, items and arena events. Stages are data (`CAMPAIGN_STAGES`), so changing the order,
mode, arena, bot count, length or bot skill needs no new code. `newCampaign` copies the known fields and freezes
them, so changing the source data later does not change a running campaign. Campaign values and match tokens are
frozen.

## Progression

- Only a win advances. A loss or a draw repeats the same stage, without limit. Winning the last stage completes
  the campaign.
- A draw is what the result card calls a draw: the top place is shared. That includes a Last Man Standing match
  where P1 is out and the two bots are level when time runs out.
- Wave has no draw: running out of time is a loss, whatever the score.

## The campaign is a value, the rules are a reducer

Everything the campaign knows is in `CampaignState`, plain JSON data. The module keeps no memory of its own, reads
no clock and draws no random numbers: the same arguments always give the same answer, also after a JSON round trip.

| Field | Meaning |
| --- | --- |
| `campaignId`, `generation` | which campaign; chosen by the caller |
| `version` | raised by every applied transition |
| `stages`, `stage`, `retries` | the definitions and where the campaign is |
| `attempts`, `activeAttempt` | matches started, and the one whose result is accepted (or null) |
| `results` | the attempts already used, with stage and outcome |

```ts
let current = newCampaign({ campaignId, generation });
current = startCampaignMatch(current, current).campaign;    // 2nd argument: the value the player acted on
const match = campaignMatch(current)!;                      // null when no match is running
let state = createState({ ...match.setup });                // add archetypes/specials for costumes
// ... play with step(); match.botIds get botInput ...
current = recordCampaignMatch(current, { ticket: match.ticket, finished: state, events }).campaign;
```

Each transition returns `{ applied, campaign }`, with `outcome` for an applied result or `reason` for a refusal. A
refusal is not an error: it returns the very value it was given. It is a compare-and-swap: the ticket (or `seen`)
must name this campaign, generation and version, and a ticket also the running attempt. `newCampaign` still throws
on unplayable data.

Starting again while a match is running abandons it; the old ticket is then refused. For different bot play on a
retry, pass `matchBotSeed(seed, match.ticket.attempt)` to the bots.

## What a UI must do

- **Keep one current campaign value and always pass that one in**, reading and writing it in the same synchronous
  step, as above. Never a value captured in a closure when the match started. The reducer is pure, so applying a
  report to an old value gives that old value's successor again; only the current value knows the report is used.
- **Give every new campaign its own `(campaignId, generation)`**, for instance by raising a counter on each start.
  Two campaigns with the same pair cannot be told apart, and one's report is accepted by the other.

## What a result is checked against

A report is refused, and the campaign stays as it was, when:

- the ticket's campaign, generation, version or attempt is not the current one (`wrong-campaign`,
  `wrong-generation`, `stale-version`, `wrong-attempt`): a second report applied to the successor, an abandoned or
  earlier attempt, another or restarted campaign;
- the state's mode, arena, roster, teams, bot skill, items or arena events differ from the stage (`setup-mismatch`);
- the match has not ended (`not-ended`: `MatchEnded` is needed; `step` drops events on the next tick, so a caller
  that reports later passes the events it collected);
- the match clock did not start at the stage's length, or the countdown was skipped (`clock-mismatch`). The state
  does not keep the duration, so it is worked out from the tick count, the time left and the end tick.

Costumes (`archetypes`, `specials`) are the caller's to choose and are not checked. `startTick` is free.

## What it does not protect against

These checks catch a caller's mistakes. They are **not cryptographic proof** of anything and do not protect against
a hostile or badly broken caller:

- **The ticket does not verify the `GameState`.** State and events are caller-supplied: the finished state of
  another match with the same setup and length is accepted, and a state can be edited or built by hand.
- Tickets and campaign values are plain data. One written by hand, for instance at the last stage, is not detected.
- A restored campaign value is not validated. Saving and loading are not part of this prototype.

A trusted result would need the module (or a server) to run the match itself. That is out of scope here.

## The local trial UI (CAMPAIGN-LOCAL-UI)

`KAMPANJA · KOKEILU` at the bottom of the local lobby starts a campaign for P1. Code:
`src/game/presentation/campaignPanel.ts` and `StationScene.ts`.

| Where | Enter / pad Start | Esc / RESET |
| --- | --- | --- |
| Campaign card (between matches) | starts the stage | ends the campaign, back to the lobby |
| Running match (P pauses, as does pad Start) | - | leaves the match; nothing is recorded and the stage stays |
| Result card | back to the campaign card | the same; the result is already recorded |

- A stage is played exactly as its data says: the lobby's items, arena events, bot level, length, series and player
  count do not apply. Costumes and the display name are the lobby's; the name is shown only and is never part of the
  campaign value.
- The arena changes on the page, without a reload. Leaving restores the lobby's players, bots, mode and arena.
- The gamepad that chooses a button on the campaign card takes P1, if no pad has it.
- **Nothing is saved.** Reloading or closing the page loses the campaign. The display scale choice, which reloads,
  is locked while a campaign is on.
- `?playtest=1` works as in other local matches; the file gives the stage's settings.

`CampaignManager` is the only holder of the campaign value. It reads it and stores the successor in one synchronous
step, draws a new random `campaignId` and raises `generation` for every campaign (outside the simulation), and takes
no report for a match that was left.

`tests/browser/campaign.spec.ts` plays the three stages through the real scene and `step`, with the countdown and
clock running. To get a chosen result quickly the test **moves fighters, lowers health and holds bots stunned**; it
says nothing about how hard a stage is for a person.

## Bot-only measurement

One run of 100 seeds per stage (seeds 1-100, `matchBotSeed(seed, 1)`, a bot also in P1's slot, balanced fighters,
no special moves), 2026-12-31:

| Stage | P1 wins | Losses | Draws | How matches ended |
| --- | --- | --- | --- | --- |
| `station` | 27 | 73 | 0 | 100 on time |
| `mesku` | 30 | 68 | 2 | 100 by elimination |
| `schoolyard` | 90 | 10 | 0 | 90 waves cleared, 10 on time |

This shows that every stage can be won and finishes within its clock. It says nothing about difficulty or fun for
a person. The test suite only checks that one seeded match per stage finishes and is recorded consistently; it
does not require a win.

## Open for the owner

- Stage order, modes and opponent counts. In bot play the two free-for-all stages are won about one time in
  three, and the wave stage that ends the campaign much more often.
- Whether two opponents ganging up is wanted on stages 1 and 2: there the bots also fight each other.
- On stage 2 a knocked-out P1 waits for the bots to finish. A later UI may want to offer a retry sooner; that
  would be a new rule.
