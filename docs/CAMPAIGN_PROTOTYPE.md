# Campaign prototype (CAMPAIGN-CORE)

**Status:** rules only, in `src/game/simulation/campaign.ts`. Nothing in the game uses it yet: no UI, saving,
network play or story. The stages, their order and opponents are a **designer proposal** that the owner has not
approved. Merging is not acceptance.

## Stages

| # | Id | Arena | Mode | Opponents | Won when (the mode's own rule) |
| --- | --- | --- | --- | --- | --- |
| 1 | `station` | station | Score Brawl | 2 bots | P1 alone has the top place (score, KOs, fewest hits taken) |
| 2 | `mesku` | Mesku | Last Man Standing | 2 bots | P1 is the last one standing, or alone best when time runs out |
| 3 | `schoolyard` | school yard | Wave with the boss | 2 enemy slots | all three waves are cleared |

The player is `P1`; in wave mode P1 is the `players` team and the bots are the `enemies`. Every match has the
two-minute clock, normal bots, items and arena events. Stages are data (`CAMPAIGN_STAGES`), so changing the order,
mode, arena, bot count, length or bot skill needs no new code.

## Progression

- Only a win advances. A loss or a draw repeats the same stage, without limit. Winning the last stage completes
  the campaign.
- A draw is what the result card calls a draw: the top place is shared. That includes a Last Man Standing match
  where P1 is out and the two bots are level when time runs out.
- Wave has no draw: running out of time is a loss, whatever the score.

## Use

```ts
let campaign = newCampaign();
const match = campaignMatch(campaign)!;          // null once the campaign is won
let state = createState({ ...match.setup });     // add archetypes/specials for costumes
// ... play; match.botIds get botInput ...
({ campaign } = recordCampaignMatch(campaign, match, state, events));
```

`recordCampaignMatch` needs the `MatchEnded` event. `step` drops events on the next tick, so a caller that records
later passes the events it collected. It throws, and changes nothing, for a result that is not the current
match's (also a second report of the same match), an unfinished match, or a state whose mode, arena, roster,
teams or match options differ from the stage. It cannot tell apart two states set up identically.

The module keeps no seed. For different bot play on a retry, pass `matchBotSeed(seed, match.number)` to the bots.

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
