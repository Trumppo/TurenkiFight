# TurenkiFight: current status

**Updated:** 2026-12-30, describing `main` at `e4e4441` (PR #276). Its CI, game harness, Pages, LAN package and
task validation runs passed.

This page says where the project stands now. The [roadmap](ROADMAP.md), [development plan](DEVELOPMENT_PLAN_SHORT_MID_TERM.md)
and task specifications keep the history. Merged, accepted by the owner and measured are three different things.

## What is in the game

| Area | State in `main` | Details |
| --- | --- | --- |
| Play | Up to eight fighters with bots. Local play and practice (local only). Online/LAN play is implemented; no test on physical separate computers is documented | [README](../README.md) |
| Modes | Score Brawl, Last Man Standing, Deathmatch, Wave with enemy types and a boss; single match or best of 3 or 5 | [Wave enemies](WAVE_ENEMIES.md), [series](MATCH_SERIES.md) |
| Arenas | Station, K-kauppa, Ravintola Mesku, työväentalo, school yard; a telegraphed event in each, can be switched off | [Arena events](ARENA_EVENTS.md) |
| Fighters | Eight pixel-art costumes, four types, one special move per costume | [Types](FIGHTER_ARCHETYPES.md), [special moves](SPECIAL_MOVES.md) |
| Combat | Knockdown, throws, guard, melee and throwable items | [Items](ITEM_RULES.md), [bots](BOT_BEHAVIOUR.md) |
| Sound and effects | Own generated effects, nine match songs and a boss song, costume shouts, arena backgrounds, announcer calls, impact effects | [Audio](M7_AUDIO_PLAN.md), [effects](IMPACT_EFFECTS.md) |
| Results | Celebration, match statistics and prizes, series totals | [Statistics](MATCH_STATS.md) |
| LAN | One-command host, downloadable Windows package (workflow artifact, no release), own-fighter prediction, network diagnostics | [Guide](LAN_PARTY_GUIDE.en.md), [online feel](ONLINE_FEEL.md), [two-computer test](LAN_DIAGNOSTICS.fi.md) |

## Owner acceptance

| Date | What the owner accepted or said | Source |
| --- | --- | --- |
| 2026-10-30, 2026-11-01 | M1 and M1.5, with documented limitations | [Roadmap](ROADMAP.md) |
| 2026-11-06 | M5, M7, M8 and M9, with the limits recorded there | [Roadmap](ROADMAP.md) |
| 2026-12-24 | The work delivered so far, including Gate G, LAN release 1.0 and the pending M10-M13 playtests | [Decision](GAME_DESIGN_DECISIONS.md#owner-decision-2026-12-24-work-so-far-accepted-development-continues) |
| 2026-12-30 | Reported a small playtest; the game seems good. Separately mentioned the different character animations and the special moves | Owner's report |

The 2026-12-24 acceptance is the owner's declaration, not test evidence: it records no result of a physical
two-computer, gamepad or audio check.

The 2026-12-30 report has no detailed results, no tested version and no full list of what was tried. Mentioning the
animations and special moves is not a recorded test of them or a separate acceptance of any milestone or feature.

## Changes merged from 2026-12-24 onwards

The 2026-12-24 decision records a date, not a time. It names Gate G, LAN release 1.0 and the M10-M13 playtests, and
otherwise refers to the work done so far. No separate owner acceptance is recorded for the changes below. Where the
[decisions](GAME_DESIGN_DECISIONS.md) approve a feature (combat slices on 2026-12-24; audio on 2026-12-25; more
songs, practice mode and special moves on 2026-12-26), that is approval to build it.

### Merged on 2026-12-24: relation to that day's acceptance unclear

The records do not show whether these came before or after the decision.

| Work | Pull requests |
| --- | --- |
| Knockdown, throws, guard, item rules and stage items | #239, #240, #244, #246, #249 |
| Pixel-art fighters and items, team marks, arena art and the työväentalo arena | #235, #237, #238, #241, #242, #245, #247, #248 |
| Livelier bots | #250 |
| Stages N1-N6 ([plan](DEVELOPMENT_PLAN_SHORT_MID_TERM.md#next-stages-planned-2026-12-24)) | #252, #254, #256-#259 |

### Merged on 2026-12-25 or later: not covered by that decision

| Work | Pull requests |
| --- | --- |
| Stages N7 and N8 | #262, #266 |
| Series of matches, school yard arena, LAN package, lobby and result polish | #263-#265, #267 |
| Network diagnostics, impact effects | #268, #269 |
| Generated sounds and songs, shouts and arena sound | #261, #270, #272, #275 |
| Practice mode, special moves, match statistics | #273, #274, #276 |

GitHub holds no review or comment records for #252-#276, so this page does not state that each had an independent
review. The [task queue](../.github/AGENT_TASKS.yaml) still lists many of these tasks as `review`, and `SOUND-N6` as
`backlog` although #254 is merged.

## Not measured or not verified

- **Network performance is `NOT_MEASURED`.** No two-computer session is recorded. The [online feel](ONLINE_FEEL.md)
  figures come from one machine with artificial delay.
- No result is recorded for a physical gamepad or the Windows firewall prompt.
- The owner chose the sound direction from candidates on 2026-12-25. No listening verdict is recorded for the other
  effects and the in-game mix, the songs added later, or the shouts, arena sounds and announcer calls.
- Balance of fighter types, special moves, items and waves is measured with bots, not with people.
- Eight fighters were recorded as hard to read in a crowd at M8. The art has changed since; there is no new verdict.

## Not built or not decided

- Pedestrian street arena, tournaments, a published release.
- Internet play has not been studied and needs an owner decision. Browser-to-browser (WebRTC) play is not scheduled
  or approved ([ADR 0001](adr/0001-network-topology.md)).

## Possible next steps

Designer suggestions, not approved work:

1. The [two-computer test](LAN_DIAGNOSTICS.fi.md), which would give the first network figures.
2. A listening and playtest round on what arrived from 2026-12-24 onwards, with the tested version noted.
3. Bring the task queue's statuses up to date.
