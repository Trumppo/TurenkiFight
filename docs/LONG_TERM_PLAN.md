# TurenkiFight long-term plan: chaotic co-op arena brawler

**Status:** Living product roadmap, rewritten 2026-12-24. The vision is the owner's; goals, order and work
packages are designer recommendations the owner can change at any time.

## 1. Product vision (owner, 2026-11-06)

> A Turenki-themed fighting game: **eight players online** and **up to four players locally**, where **80 % is
> chaos and 20 % is skill**. Spiritual ancestors: *Target Renegade* and *Streets of Rage*.

Translation into design rules:

- **Local focus first.** The living-room case is four humans on one machine, with bots filling the rest. Online is
  the same game with eight humans.
- **Chaos is a feature, not a bug.** Many fighters, moving hazards, throwable objects, noise. But chaos must be
  *legible*: every hazard is telegraphed, every hit has a visible cause, and nothing kills without warning.
- **Skill is spacing and timing.** The 20 % is expressed in positioning, reach, timing and reads. Chaos may decide
  a scramble, but a skilled player must be able to win consistently over several rounds.
- **Beat-em-up feel.** Punchy hits, fast movement, short rounds, immediate rematch. Camera and presentation support
  that feel; simulation stays deterministic.

## 2. Where the game is (2027-01-02)

Playable locally and over a LAN with up to eight fighters and bots, four modes, six arenas, eight pixel-art fighters
with a special move each, items, best-of series, a local tournament and practice mode. What is merged, accepted and
measured is listed in [current status](CURRENT_STATUS.md). Network performance over two machines is `NOT_MEASURED`.

## 3. Long-term goals

| Goal | Meaning | Reached when |
| --- | --- | --- |
| G1 The LAN party just works | Anyone hosts and joins without help; an evening runs without restarts | No known crash or lost event; playable with added input delay |
| G2 Fighters play differently | Choosing a fighter is a real choice | Types first, then one special move each, no fighter dominating bot and playtest results |
| G3 Turenki is recognisable | Each place looks and behaves like itself | Each arena has its own event; at least two further Turenki places |
| G4 Reasons to play again | More than single matches | Match options, a series or tournament, co-op with enemy types and a boss |
| G5 Looks and sounds finished | Consistent pixel art and audio | Own sounds for every action, mixed; menus and results match the game's style |
| G6 Easy to get | Playing takes no setup knowledge | A downloadable package; internet or browser-to-browser play only after its own owner decision |

## 4. Work packages

Stages N1-N8 are described in [the development plan](DEVELOPMENT_PLAN_SHORT_MID_TERM.md).

| Package | Goal | Contents, in order | Depends on | Owner decision needed |
| --- | --- | --- | --- | --- |
| WP1 LAN quality | G1 | N1 robustness, N8 online feel | - | No |
| WP2 Fighters | G2 | N2 types; special-move design; special moves | N2 before moves | The move list |
| WP3 Match setup | G4 | N3 options; series of matches with a running score | N2 (same lobby screens) | No |
| WP4 Places | G3 | N4 arena events; school yard; pedestrian street | - | Own photos improve them |
| WP5 Items and co-op | G4 | N5 items; N7 enemy types and boss | N5 before N7 | No |
| WP6 Sound and presentation | G5 | N6 sounds and mix; menus; online results celebration | - | No |
| WP7 Distribution | G6 | Downloadable package with one-click host; study of internet play | WP1 | Yes, for internet play |

WP7, 2026-12-25: the downloadable Windows package of the LAN host is built by the **LAN package** workflow
(task `LAN-PACKAGE`). No release is published, and internet play has not been studied.

WP4, 2026-12-25: the school yard is the fifth arena ([ARENA-SCHOOLYARD](ARENA_SCHOOLYARD.md)), drawn without a
photograph. The pedestrian street is not made.

Order of work: WP1, WP2 and WP6 first because they touch different files; then WP3 and WP4; then WP5 and WP7.

## 5. Phases from here

Added 2027-01-02. Order and contents are designer suggestions; none of it is approved by being listed.

| Phase | Aim | Contents | Done when | Owner decision needed |
| --- | --- | --- | --- | --- |
| P1 Real play | Replace guesses with evidence | An evening with friends on two or more computers with gamepads and sound; record the version tested, faults and verdicts | Results are written down, including what failed | Arranging the session |
| P2 Read the chaos | Eight fighters stay readable | Name plates that avoid each other; larger plates on small screens; balance changes only from P1 | Players find their fighter in a crowd | Look of the plates |
| P3 More Turenki | Reasons to return | Pedestrian street, daily challenge screen, second costume colours, longer campaign | Each item merged and played | Which items, and reference photos |
| P4 Feel | Each action is felt | Gamepad rumble, air kick, listening round on sound and music | The owner has listened and played | Air kick changes the rules |
| P5 First release | Someone outside the group can play | Version number, release package, licence and name check, player guide | A stranger starts a match from the guide | Publishing; business names |

## 6. Farther goals (proposals only)

| Goal | Meaning | First small step | Main risk |
| --- | --- | --- | --- |
| G7 Phone as gamepad | Eight people join without eight controllers | A touch controller page for a LAN room, then measure delay | Input delay on home Wi-Fi |
| G8 Party screen | One TV shows the match; players and spectators join from their own devices | A spectator seat that only receives snapshots | Server load and room rules |
| G9 Turenki story | A co-op journey through the places, each with its own boss | Link the existing arenas in the campaign | Art and writing volume |
| G10 Content without code | New arenas and events from data files | Describe one existing arena fully as data | Determinism and versioning |
| G11 Play from anywhere | Friends outside the home network | A written study of hosting and cost | Security, upkeep; needs an owner decision (ADR 0001) |
| G12 Playable for more people | Finnish or English throughout, colour-safe team marks, adjustable text size | One language switch for menus | Layout on small screens |

## 7. What we deliberately do not do

- No side-scrolling camera or scrolling stages: the fixed arena is the identity and keeps netcode simple.
- No matchmaking service, accounts or progression while the game is a local/LAN product.
- No physics engine, no rollback netcode. Deterministic fixed-step plus interpolation is enough at this scale.
- No procedurally generated levels. Turenki locations are hand-made.

## 8. How this plan is kept honest

- Every work package lists what it does **not** include.
- Every claim about performance or networks is either measured and linked, or marked `NOT_MEASURED`.
- Merging is not acceptance; the owner accepts.
- The plan is updated when the owner's direction changes, not silently reinterpreted.
