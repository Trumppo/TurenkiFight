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
mode, arena, bot count, length or bot skill needs no new code. `newCampaign` copies the known fields and freezes
them, so changing the source data later does not change a running campaign. Campaign values and match tokens are
frozen.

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
// ... play with step(); match.botIds get botInput ...
({ campaign } = recordCampaignMatch(campaign, match, state, events));
```

`match` is also the token the result is reported with. Keep the object itself, and the campaign value it was issued
for, until the result is recorded.

## One result per campaign value

A campaign value takes exactly one result. A second report from the same value throws, even with the same token and
state, and a refused report does not use the value up. So a value never has two successors, and a late callback that
still holds an old one gets no state it could put over a newer one. Keep the returned campaign: the old value cannot
produce it again.

This was chosen over returning the same next campaign again (idempotent), which would have handed a late callback an
outdated state and left the check to a UI that does not exist yet. The cost is that the module remembers, in memory,
which values are used, so `recordCampaignMatch` is deterministic but not a pure function of its arguments.

**A UI must still check that the value it reports from is its current campaign** (`campaign !== current`: drop the
result). The module cannot know that a campaign with no result yet was abandoned, for instance by starting over: a
late report for it is accepted and returns a state of the abandoned campaign.

The module keeps no seed. For different bot play on a retry, pass `matchBotSeed(seed, match.number)` to the bots.

## What a result is checked against

`recordCampaignMatch` throws, and changes nothing, when:

- a result is already recorded from this campaign value;
- the token is not the object issued for this campaign value: an earlier attempt's, another or restarted campaign's,
  a copy, or a rewritten setup;
- the match has not ended (`MatchEnded` is needed; `step` drops events on the next tick, so a caller that records
  later passes the events it collected);
- the state's mode, arena, roster, teams, bot skill, items or arena events differ from the stage;
- the match clock did not start at the stage's length, or the countdown was skipped. The state does not keep the
  duration, so it is worked out from the tick count, the time left and the end tick.

Costumes (`archetypes`, `specials`) are the caller's to choose and are not checked. `startTick` is free.

## What it does not protect against

The token and these checks catch a caller's mistakes. They are **not cryptographic proof** and do not protect
against a hostile or badly broken caller:

- The state and events are caller-supplied. Nothing ties them to the token: the finished state of another match
  with the same setup and length is accepted, and a state can be edited or built by hand.
- A campaign value written by hand, for instance at the last stage, is not detected. A copy of a value is a new
  value, with its own token and its own one result.
- Tokens live in memory. After a serialised campaign is restored, ask `campaignMatch` again and play the match
  from the start. Saving is not part of this prototype.

A trusted result would need the module (or a server) to run the match itself. That is out of scope here.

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
