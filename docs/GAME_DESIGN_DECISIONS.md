# TurenkiFight — approved future game design decisions

**Status:** Design specification / future backlog, NOT a claim that these mechanics are implemented. Recorded 2026-10-30. Numeric timings and tuning values below are provisional until playtesting.

## Design intent
Four-player-or-more accessible 2.5D arena brawler: controlled chaos, readable hits, timing and spacing. 80% Smash-like party feel + 20% Street Fighter-like skill; not a randomness ratio. Three action buttons: punch, kick, jump; free planar/depth movement. Multiple players may choose the same character; differentiate player identity and palette. Character archetypes balanced/fast/heavy/reach; character-specific special moves postponed beyond initial M2.

## Core controls and tactical triangle
- Punch: normal punch; with held item, item attack.
- Kick: normal kick.
- Jump: jump.
- Punch + kick: throw a nearby fighter if hands free; if carrying an item, throw the item instead. Item takes priority; carrying an item disables all fighter throws.
- Punch + jump: short all-direction guard; guard is independent of movement/facing direction in the 2.5D arena.
- Attack interrupts vulnerable throw startup; guard defeats normal strikes; throw defeats guard. Guard is brief and cannot be held indefinitely. Guarding an item strike prevents HP damage but may allow small pushback.
- Simultaneous-button recognition/buffering and accidental-input prevention require prototype tests. No new action button.

## Combat reactions
- Punch: light stagger; kick: heavier stagger/knockback.
- Strong impacts, throws or collisions can knock a fighter down.
- **Knockdown != KO**. A knocked-down fighter remains briefly on the ground and stands automatically if not picked up; provisional grounded duration ~1.2 s.
- **Grounded fighters cannot take any damage** from punches, kicks, items or collisions, but can be picked up and thrown by another fighter with free hands.
- Ground pickup is slower and interruptible; a lifted fighter cannot recover mid-throw.
- A fighter thrown from the ground takes **no HP damage** from pickup, flight, landing or impact.
- The grounded fighter thrown as a projectile can knock down other standing fighters; these secondary collisions also do **no HP damage**. One throw may knock down multiple players, but secondary victims do not automatically become new flying projectiles.
- Prevent infinite regrab chains via brief grab immunity or other tested recovery protection. Normal stagger should not be infinitely extended by repeated hits.
- Actual KO at zero HP and respawn remain separate. Whether a KO body can be thrown was not approved; default is **no** until owner decides.
- Standing-fighter throws prioritize displacement, knockdown and crowd control, not large direct damage; precise damage and protection need playtests.

## Pick-up items
- Hybrid spawning: stage-specific fixed items plus items spawned during a match. Spawn logic must be deterministic, seedable and data-driven.
- Automatic pickup when a standing, empty-handed fighter walks over/near an item. No pickup button.
- Carry exactly one item. While carrying, no fighter throws and no pickup of another item.
- Item in hand: punch uses it, kick remains normal, punch+kick throws the item, jump and punch+jump remain jump and guard.
- Dropped item remains eligible for pickup by other fighters; no immediate re-pickup loop by the dropper. Knockdown drops held item. Grounded/airborne fighters cannot pick up items.
- Bat strike causes **strong stagger**, not automatic knockdown. Only a specially strong, predictable hit knocks down; avoid random critical hits. Bat guard prevents HP damage, with possible pushback.
- Items use **time-based lifecycle** rather than a hit-count durability system. Provisional **15 s active lifetime from first pickup**, continuing through drops/ownership changes. Picking up again does not reset timer.
- During the final **3 s** item visibly blinks, increasingly fast, before disappearing. Disappearance must not interrupt an attack already committed.
- Uncollected items have a separate ground despawn timer to avoid clutter.
- Thrown item disappears after collision. Flight direction, velocity, collision count and exact effects remain OPEN.
- Cap loose items (provisional three), configure spawn times/locations and item types per arena. All timers use simulation ticks, not wall time.
- A grounded player cannot be damaged by item attacks.

## Room/lobby (future online multiplayer)
- LOCAL FIGHT distinct from CREATE FIGHT and JOIN FIGHT.
- First entrant hosts room, configures arena, mode, max players, duration and optional code; public/discoverable or private.
- At least two participants, all READY, host starts manually; changes to character reset individual READY, changes to room settings reset all READY.
- Countdown, match, results and return to same room for rematch.
- Separate network connections, player slots and fighter identities; multiple local players may share one network client.
- Room state machine independent of deterministic simulation. Transport decision: central authoritative WebSocket server ([ADR 0001](adr/0001-network-topology.md), owner-approved 2026-11-02); no network measurement exists, and the WebRTC prototype remains an evaluated alternative.

## Design questions still open
1. Exact guard duration, cooldown and throw input buffer; whether guard fully protects against every item projectile.
2. Standing throw damage and grounded regrab protection timing.
3. Strong bat-hit knockdown trigger.
4. Thrown item trajectory, multiple-target collision, damage and recovery.
5. Exact ground despawn time, spawn rates and item type list.
6. Knockdown duration, recovery invulnerability and KO body handling.

## Implementation strategy
Do not bundle all of this into one PR. First define input/state transitions and headless tests for guard/throw/knockdown; then introduce typed items and deterministic spawn/lifetime; finally integrate visuals, effects and balance tests. Each slice needs owner-approved scope.

## Decisions made in November 2026

- **Player limit: eight.** Approved by the owner on 2026-11-03 after establishing that four was never a product
  decision. Implemented as one `MAX_PLAYERS` constant; slots 5-8 are gamepad or bot slots.
- **Three modes:** Score Brawl, Last Man Standing, Deathmatch, with mode chosen at match creation. A full tie
  ends as a draw (owner, 2026-11-03).
- **Local bots:** a deterministic, seeded input policy can fill empty slots so one player can test a full match.
- **Arena:** Ravintola Mesku, selected and visually accepted by the owner on 2026-11-02; the station remains the
  default.
- **Audio:** procedural placeholder cues and chiptune only for now; real samples and mixing are deferred by the
  owner.

## Owner direction 2026-11-07: shrinking field belongs to the mode

- The shrinking-field hazard is a **Deathmatch mode rule**, not an arena property. The Deathmatch zone (`zone.ts`, `modes.ts`) stays a mode rule.
- Arena hazards are fixed, arena-bound data (for example the K-kauppa shelf band, ADR 0006). They do not shrink the playing field.
- Consequence: a shrinking field in another mode is a mode rule change that needs its own decision; it is not added to arena data.
- Status: owner-stated direction. Not an implementation claim.

## Owner decision 2026-11-11: retro-only visual style

- Owner chose: retro is the only supported visual style. The former classic build-time path, fallback art and classic test matrix are removed.
- `VITE_FIGHTER_CANVAS=expanded` remains an optional retro rendering experiment.
- Status: owner decision recorded. The default change itself is not implemented and needs its own PR after the two approvals.

## Owner decision 2026-11-07: desktop only

- The game is not meant to be played on mobile. Touch controls and mobile browser support are out of scope.
- Visual review uses desktop sizes (640x360 logical canvas, 1280x720). Phone-sized captures are not required.
- Status: owner-stated decision.

## Owner approval 2026-12-24: implement the combat design in slices

- The owner approved (2026-12-24, "kyllä") implementing the approved design above in separate slices:
  1. knockdown and get-up;
  2. picking up and throwing a downed fighter;
  3. standing throw and guard;
  4. item rules (automatic pickup, punch uses the item, punch+kick throws it, 15 s lifetime blinking for the last 3 s), then a melee item.
- Slice 1 values are in [KNOCKDOWN.md](KNOCKDOWN.md), slice 2 in [BODY_THROW.md](BODY_THROW.md), slice 3 in [STANDING_THROW_GUARD.md](STANDING_THROW_GUARD.md), slice 4 in [ITEM_RULES.md](ITEM_RULES.md). They are implementer choices within this design, still open to playtest tuning.
- Status: owner approval to implement. Implementation status is tracked in `.github/AGENT_TASKS.yaml`.

## Owner direction 2026-11-12: start-to-lobby onboarding

- On browser load, show a retro title/start screen; any user button press leads
  to a main menu with LOCAL FIGHT, CREATE ROOM and JOIN ROOM.
- A new retro splash image is approved as a narrow pre-Gate-G exception to the
  earlier deferral of new graphics. This does not reopen arena art updates or
  authorize broad visual rework.
- Reuse the existing procedural chiptune; no new soundtrack is approved. Since
  browsers block reliable audio autoplay, audio starts after the first user
  activation.
- Local and online participating humans must READY before the host starts.
  Character appearance and display name are per-slot presentation metadata;
  stable P1-P8 identities remain unchanged in simulation/protocol scoring and
  replay.
- The post-start main menu includes LOCAL FIGHT, CREATE ROOM and JOIN ROOM.
- Status: owner direction for implementation. Gate G remains pending until the
  owner playtests and explicitly accepts or gives follow-up direction.

## Owner decision 2026-12-24: arena art from traced photos

- Arena backgrounds are made by tracing a freely licensed or own photograph and rendering it with a shared
  material kit (`docs/visual/ARENA_PIPELINE_PROPOSAL.md`).
- Turengin työväentalo is approved as a fourth playable arena.
- K-kauppa and Ravintola Mesku may be used (owner's statement). Both arenas keep their names, and K-kauppa
  its id and shelf hazard; their backgrounds are improved with the same materials.
- CC BY-SA and CC BY photo sources are accepted when the credit is visible in the game.
- Status: owner decision recorded. Not an implementation claim.

## Owner decision 2026-12-24: work so far accepted, development continues

- The owner declared that, for this round, the tests and approvals of the work done so far may be considered
  performed and passed, and asked to continue development and to plan further steps and features.
- This accepts the delivered work, including Gate G, LAN release 1.0 and the pending M10-M13 playtests.
- It is an owner declaration, not test evidence: network figures stay `NOT_MEASURED`, and no result of a physical
  two-computer, gamepad or audio check is recorded.
- Work still open in a pull request on this date needs its normal CI and independent review.
- The next stages are in [DEVELOPMENT_PLAN_SHORT_MID_TERM.md](DEVELOPMENT_PLAN_SHORT_MID_TERM.md).

## Owner feedback 2026-12-24: the sound needs work

- The owner states that the current single-tone sounds are too weak compared with the intended result, and that
  audio needs attention.
- Open: buy a ready-made sound pack or generate our own. The owner has not decided.
- N6 (#254) added more cues with the same synthesizer approach; it does not close this.
- Status: recorded feedback and an open question. Nothing is bought or approved.
- Music (owner, same day): the three-note loop needs livening up. It must have a beat and a brisk melody line.

## Owner decision 2026-12-25: the game uses the project's own generated sounds and songs

- The owner listened to the audio candidates (#261) and chose option C, the project's own generation: the
  effects and **all three songs** (Asemalaituri, Mopokuja, Torikahakka) were clearly better. Take them into use.
- This answers the open question of 2026-12-24 (no sound pack is bought) and supersedes "reuse the existing
  procedural chiptune; no new soundtrack is approved".
- Punch, heavy hit, throw and knockout follow the chosen candidates; the other effects follow the same layered
  style. The song changes from match to match, never the same twice in a row, and the lobby plays one of them.
- Status: decision recorded and implemented in AUDIO-ADOPT. The owner has not yet listened to the other
  effects or to the mix in the game.

## Owner request 2026-12-26: more songs like the three

- The owner liked the three generated songs and wants more of them; the boss fight may have a harder one.
- MUSIC-MORE adds six rotation songs and a boss song in the same style. The match songs come in random order
  with no repeat before every one has played.
- Status: implemented, **not yet listened to by anyone**. The owner culls by name on the listening page.

## Owner decision 2026-12-26: local practice mode

- Approved: a local practice mode with no time limit or score, a chosen opponent behaviour (stands, blocks or
  bot), health and cooldowns that come back, a chosen item, a visible move list for keys and gamepad and a way
  back to the lobby.
- Status: implemented in PRACTICE-MODE ([practice mode](PRACTICE_MODE.md)); not yet playtested by the owner.

## Owner decision 2026-12-26: special moves

- The owner approved ("Tehdään") one special move per costume, the step postponed earlier in this document.
- Control: kick and jump together, with no new button, buffered like the other chords. About 8 s of recharge and
  a visible "ready" mark.
- Moves: P1 coat spin (Takinpyörähdys, hits around), P2 pounce kick (Pomppupotku, long leap and a kick down),
  P3 ground quake (Maanjäristys, those nearby fall), P4 stick swing (Kepinheilautus, long arc, shoves far),
  P5 whistle (Pillin vihellys, those nearby stop briefly), P6 handbag whirl (Käsilaukkumylly, spins forward,
  several hits), P7 slide tackle (Liukutaklaus, knocks down), P8 bumper charge (Ajopuskuri, long straight rush).
- Guard, knockdown protection, teams and the boss apply; no endlessly chainable lock. Values are data and
  moderate, bots use the moves, and no costume or type may dominate in measured bot matches.
- Status: owner decision recorded. Values and measurements: [SPECIAL_MOVES.md](SPECIAL_MOVES.md).

## Owner decision 2027-01-01: the room outlives its host

- Approved: if the room host disconnects, reloads or leaves, the host role moves to another connected player and
  the match continues. The old host may return as a normal player.
- Implemented in RECONNECT-TAKEOVER, on the WebSocket match server. The successor is the connected player in the
  lowest seat. Bots never hold the role.
- Lobby: the role moves at once and everyone else stays seated and ready. The new host gets the room settings and
  HOST START. The old host's seat is free.
- Match: the match goes on. A dropped host's seat is held like anyone's; a host who pressed LEAVE holds none.
- Result screen: the new host gets the back-to-lobby button and may start a rematch without missing players.
- If only held seats remain, the role waits for whoever returns first. The room closes when no player is connected
  or held.
- A hung connection replaced by the same player's rejoin keeps the role, because the player is the same.
- The WebRTC prototype, where the room lives in the host's page, still closes on host loss.

## Owner decision 2027-01-01: a reload is a dropped connection

- Approved: reloading the page during a match is treated as a disconnect. The seat is held for 30 s and the join
  form comes back on JOIN ROOM with the room code, so one press returns the player.
- The page keeps the server address, room code and slot in that tab's `sessionStorage` only, never in the URL or
  a log. It is used only after a reload (or browser back/forward), and cleared by LEAVE and by a lobby.
- Closing or navigating away from the page counts the same as a reload.
- LEAVE is deliberate: the seat is free at once and there is no way back into that match. The player can join on
  the result screen or in a lobby. The form comes back on JOIN ROOM when other players stay in the room.
- No protocol change: the page simply closes the socket without sending a leave request.

## Owner decision 2027-01-01: Turenki arena looks

- Approved: the station and Ravintola Mesku redraws (#318), and the old Turenki school, today's K-Supermarket and the
  red workers' hall in winter (#319), including removal of the traced workers' hall photo and its in-game credit.
- The art is the project's own pixel art; reference photos are not committed. Business names are plain lettering.
- This is approval of the look only, not milestone acceptance. Permission to use the business names in a public
  release has not been asked.

## Owner approval 2027-01-01: local tournament screens and format

- Approved: the local tournament screens (TOURNAMENT-UI-LOCAL) and the existing format: single elimination for 4 or 8
  entrants, one bout at a time in bracket order, a drawn bout played again, no third-place bout, and any mix of humans
  and bots. Bouts are ordinary matches, and the champion is shown on a card.
- Not part of the approval: saving, network play, byes for 3, 5, 6 or 7 entrants (the screens offer only 4 and 8),
  withdrawals and forfeits, and a tie-break in place of replay. Whether draws are replayed without limit or give way
  to a tie-break after some number of draws is still open.
- Status: implemented in the local lobby and merged in #325. Rules: [TOURNAMENT.md](TOURNAMENT.md).
- This is approval of the format and the look, not milestone acceptance.

## Owner delegation 2027-01-01: three costume looks (TURENKI-FIGHTER-SKETCHES)

- Delegated: on 2027-01-01 the owner delegated approval of this costume swap to the agents. The PR is opened for
  review and is not merged by the agent; the owner makes the merge call. This record is not milestone acceptance and
  not product acceptance.
- The three most generic costumes are redrawn: P2 BLUE JACKET becomes SUGAR SHIFT, P7 HOODED STUDENT becomes SAUNA
  REGULAR and P8 COMMUTER becomes MOPED YOUTH. The station master and kiosk vendor are left alone.
- Purely cosmetic: slot IDs, fighter types, special moves, hitboxes, timing and simulation are unchanged. The special
  move's prop is a moped helmet in place of the briefcase.
- Persona lines are Finnish, at most 60 characters ([personas.ts](../src/game/presentation/personas.ts)).
- Shouts keep their voices; the costume swap does not change the synthesized sound.

## Owner delegation 2027-01-01: sugar factory art (ARENA-SOKERITEHDAS)

- Delegated: the owner delegated approval of the sugar factory arena's art to the graphics agent on 2027-01-01.
  No per-PR owner approval is needed; the art merges after CI and an independent review pass, under the agent
  merge policy.
- Covers the backdrop and the beet wagon sprite drawn in this PR, and the fighter marker floor colour that follows
  from the backdrop. The arena's rules are approved separately and are not changed here.
- This is delegated approval of the art, not milestone acceptance and not a product or design acceptance of the
  arena. The art is the project's own pixel art from a hand-placed redraw; reference photographs are not committed.

## Owner delegation 2027-01-02: overnight queue

- The owner said, the night of 2027-01-01: nothing needs the owner's approval, merge everything, and run jobs on the
  second computer on the local network to spare the main one.
- Applied as: agents merge without the owner's look or design sign-off, including new looks. Required CI and an
  independent review stay as conditions.
- This is not milestone or product acceptance. It covers that night's queue, not later work.

## Owner approval 2027-01-02: crowd numberplate fade and separation (CROWD-READABILITY)

- Approved: the look of the fade and separation of crowded fighter numberplates, as in [CROWD_READABILITY.md](CROWD_READABILITY.md) and PR #335. Crowded plates fade toward a floor, plates that would overlap are moved apart, and a lying or KO plate keeps its anchor.
- One change approved with it: the human plate floor is 0.85 (was 0.6). The bot plate floor stays at 0.4.
- Not covered by this approval: whether team-mode plates should fade (they stay at alpha 1 in the PR). That question is still open for the owner.
- Status: implemented on `graphics/crowd-readability-fade` in PR #335, not merged.
- This is approval of the look, not milestone acceptance.
