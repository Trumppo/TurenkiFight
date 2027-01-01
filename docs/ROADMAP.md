# TurenkiFight – Prototype Roadmap v0.5

**Updated:** 2026-12-30. Milestones, not calendar commitments. **Milestone 5 gate changed by the owner on 2026-11-02:** the transport decision is based on a literature review plus single-machine measurements; LAN/internet/TURN runs are no longer required and were never performed. See [next engineering gates](M2_NEXT_GATES_2026-10-31.md).

**Network architecture decision: DECIDED (2026-11-02) — central authoritative WebSocket server.** The owner approved [ADR 0001](adr/0001-network-topology.md) on the basis of a documented source review plus single-machine measurements; no network measurement was performed. Architecture B remains in the repository as an evaluated alternative and WebTransport is the leading reconsideration candidate. See the [benchmark plan](NETWORK_BENCHMARK_PLAN.md).

> **Update 2027-01-01 (`main` at `abbeec2`):** reconnect takeover, host handover and reload rejoin, an animated title screen, the first Turenki arena redraws and a private test rig were merged; see [current status](CURRENT_STATUS.md). No milestone was accepted by these.
>
> **Earlier checkpoint (2026-12-30, `main` at `e4e4441`):** see [current status](CURRENT_STATUS.md). On 2026-12-24 the owner accepted the work delivered until then, including Gate G, LAN release 1.0 and the pending M10-M13 playtests ([decision](GAME_DESIGN_DECISIONS.md#owner-decision-2026-12-24-work-so-far-accepted-development-continues)). That is a declaration, not test evidence. The decision records only a date, so whether a change merged on 2026-12-24 came before or after it is unclear; changes merged on later days are not covered by it. Neither group has a separate acceptance. On 2026-12-30 the owner reported a small playtest and that the game seems good, and separately mentioned the different character animations and the special moves; no detailed results or separate acceptance were given. Network performance stays `NOT_MEASURED`. Milestone sections below record history. An unticked box there can mean implementation or hardening work that was not done, a measurement that was not made, or a playtest with no recorded result; the boxes were not all re-checked against later work.

> **Historical checkpoint (2026-12-23, `main` at `6c90ec5`):** M1 and M1.5 are accepted with documented limitations. Four modes (Score Brawl, Last Man Standing, Deathmatch, Wave) are playable locally and online with up to eight players. The station entry screen offers LOCAL and ONLINE (#211). LOCAL has per-seat names, fighter choice, human READY and a dedicated fighter renderer (#212). The WebSocket server supports optional TLS/WSS, room codes, limits and rejoin; these are not authentication. Retro is the only visual style. **Open:** owner playtest of the entry screen and local roster, online name/character synchronisation, and Gate G acceptance. No network was measured; every network field stays `NOT_MEASURED`. Current order of work: [development plan](DEVELOPMENT_PLAN_SHORT_MID_TERM.md). The milestone sections below record history.

## Milestone 0 – Project foundations

**Status: technically complete (2026-10-24).** User verified both GitHub Actions and the deployed browser prototype. License selection remains a separate administrative follow-up.

- [x] Initial game vision and design documents
- [x] Initialize TypeScript + Vite + Phaser prototype scaffold
- [x] Add Vitest smoke tests and GitHub Actions deployment workflow (execution not yet verified)
- [x] Verify clean build and CI; publish and verify first GitHub Pages build (user confirmed Actions and deployed game work on 2026-10-24)
- [x] Decide code and art licenses (owner decision 2026-11-04: code MIT, art and audio CC0 1.0; see [LICENSE](../LICENSE), [LICENSE-ASSETS](../LICENSE-ASSETS) and [LICENSE_DECISION.md](LICENSE_DECISION.md))

## Milestone 1 – Local playable slice

**Status: ACCEPTED WITH DOCUMENTED LIMITATIONS (2026-10-30).** Project owner confirmed a playable browser match with movement, hits, scoring, start and finish. Five Playwright game-harness scenarios and the CI checks passed before PR #18 was merged. See [M1 acceptance report](M1_ACCEPTANCE_REPORT.md).

- [x] Fixed 640 × 360 logical presentation and Turenki station arena (revised from the early 384 × 216 prototype)
- [x] Four local player slots with explicit keyboard/gamepad join; physical controllers remain unverified
- [x] Punch, kick, jump kick, hit detection and KO/respawn/protection simulation
- [x] Score Brawl with 120 s timer, score/HP HUD and results
- [x] X/Y movement, Z jumping and depth ordering implemented; visual quality at all scales remains follow-up QA
- [x] Deterministic fixed-step simulation, replay regression and browser combat tests
- [x] Automated four-player complete match, mobile viewport, punch, KO/respawn and repeatability harness

**Accepted limitations / follow-up QA:** physical gamepad hardware; four-player readability at multiple scales; fresh 960 × 540 configured browser and replay comparison; production GitHub Pages console/network inspection. Eight-fighter simulation scalability is tested but eight simultaneous UI fighters are not an M1 requirement.

**Exit:** four-player local Score Brawl playable and automated full-match verified; user accepted milestone with these limitations.

## Milestone 1.5 – Retro raster visual upgrade

**Status: ACCEPTED WITH DOCUMENTED LIMITATIONS (2026-11-01).** Art direction approved 2026-10-30. Early-1990s raster aesthetic inspired by Janne50v card technique, not its Dune theme. 640 × 360 logical camera preserved; 320 × 180 art grid remains provisional. See [M1.5 acceptance report](M1_5_ACCEPTANCE_REPORT.md).

- [x] Approve one fighter and Turenki station visual proof (PR #21)
- [x] Finish four fighters, station, HUD and impact effects without changing gameplay (PRs #30, #36, #39, #44, #47)
- [x] Pass automated visual QA at native, integer-scaled and mobile sizes, including viewport regression fixes (PRs #52, #68, #76, #83)
- [x] Publish retro mode in the production Pages build (PR #85) and confirm the published page requests the retro station asset

**Accepted limitations / follow-ups:** VIS05-02 (1920×1080 uses substantial unused space; larger integer display scale may be desirable) and VIS05-03 (in-canvas HUD text is small at 390×844; physical-device legibility unverified) are **deferred to Milestone 7 polish** by the owner on 2026-11-01. Physical gamepad hardware remains unverified, and the Playwright full suite shows load-sensitive flakiness in the 120 s harness. The 48×64 P1 canvas remains an opt-in experiment, not the default.

**Exit:** user-approved visual upgrade with unchanged deterministic gameplay and green tests; owner accepted the milestone with the limitations above. See [M1.5 visual upgrade plan](M1_5_VISUAL_UPGRADE.md).

## Milestone 2 – Shared multiplayer foundations (transport-neutral)

**Status: IMPLEMENTED AT THE TRANSPORT-NEUTRAL LEVEL.** Canonical v1 protocol and authorized ingress are merged in PR #41 with hardening in #43, independently reviewed as PASS WITH LIMITATIONS ([report](M2_INDEPENDENT_TESTER_REPORT.md)). The **session envelope contract is owner-approved (2026-11-01)** and implemented in `src/game/session/**` (PR #94, independent Tester PASS WITH LIMITATIONS). The deterministic in-memory benchmark harness merged as PR #79 and the documented scenarios are executable as PR #97; both provide correctness fixtures only, not transport measurements.

- [x] Finalize versioned InputFrame, StateSnapshot and event schemas; room lifecycle covered by the session envelope and its trusted gateway
- [x] Separate simulation, authority, rendering, mode rules and transport adapters (transport adapters exist for WS and WebRTC)
- [x] Implement scripted fixtures, replay checksums, benchmark telemetry and synthetic clients (PR #79, #93, #97)
- [x] Establish identical test workloads for both architectures (same seed `12345`, fixture `7fddf007…`, 300-tick loopback)
- [ ] Add baseline latency, tick duration and bandwidth measurements (blocked: requires owner-provided network environment)

**Exit:** one shared simulation/protocol can be driven by both transport prototypes.

## Milestone 3 – Architecture experiment A: central WebSocket server

**Status: CORRECTNESS PROTOTYPE MERGED (PR #98, `db3112b`), INDEPENDENT TESTER PASS WITH LIMITATIONS.** Loopback only; no authentication, TLS, rate limiting or host migration. Full 7200-tick runs are executable via `npm run bench:ws -- --ticks=7200 --tick-mode=manual` (PR #102), and the benchmark now has separate server and client roles for multi-machine runs (PR #104). `interval` remains the real-time approximation.

- [x] Implement central authoritative 60 Hz TypeScript game session (`server/ws/authoritativeWsSession.ts`)
- [x] Implement WS room join, input processing, state snapshots and disconnections (prototype; no production security)
- [ ] Measure 4/8/12/16 clients on physical LAN and across internet
- [ ] Test loss/jitter, CPU, bandwidth and cost

**Exit:** measured WebSocket baseline with reproducible results.

## Milestone 4 – Architecture experiment B: WebRTC browser host

**Status: CORRECTNESS PROTOTYPE MERGED (PR #100, `ac19645`), INDEPENDENT TESTER PASS.** Loopback ICE only; the benchmark emulates the DataChannel, so no NAT/TURN path is exercised. A served browser harness for two-machine runs remains in the backlog (`M2-NETWORK-ADDRESSABLE-WEBRTC-HARNESS`) because the owner removed the LAN measurement requirement on 2026-11-02.

- [x] Implement WebSocket room signaling and browser-host authoritative session (`server/signaling/**`, `webrtcHostSession.ts`)
- [x] Implement WebRTC DataChannel star topology and client connection lifecycle (one host, up to four clients)
- [ ] Test direct connectivity, NAT/CGNAT, STUN and TURN-relayed scenarios
- [ ] Measure same workload, snapshot/input rates and impairments as experiment A
- [x] Test host exit behaviour: host loss terminates the session without authority migration

**Exit:** measured WebRTC baseline directly comparable to A.

## Milestone 5 – Architecture decision (literature + single-machine evidence)

**Status: ACCEPTED — ARCHITECTURE A (decision 2026-11-02, milestone accepted by the owner 2026-11-06).** The owner changed the gate on 2026-11-02: no LAN, internet or TURN runs were required. The decision rests on documented sources plus single-machine measurements, weighted toward low latency and smooth motion. Acceptance covers the decision and its evidence record; it does not claim measured network performance, and every network field stays `NOT_MEASURED`.

- [x] Measure what does not need a network: bytes per input and snapshot per player, snapshot size at 10/20/30 Hz, tick duration p50/p95/p99 over 7200 ticks, snapshot encode cost, process CPU and memory (PR #107)
- [x] Review sources for transport behaviour (TCP head-of-line blocking, SCTP/UDP DataChannels), NAT/CGNAT and TURN cost, browser support and backgrounding (PR #106)
- [x] Write `docs/adr/0001-network-topology.md` with sources, measurements, weighting, open risks and reconsideration criteria — **decided: architecture A, central WebSocket authority**
- [x] State explicitly in the ADR that no network environment was measured
- [x] Owner approved the selection on 2026-11-02
- [x] Publish the committed local results under `benchmarks/results/` (PR #107)

**Exit:** a documented, traceable choice approved by the owner; no predetermined winner. Network behaviour that was not measured is recorded as a risk, not as evidence. See [benchmark plan](NETWORK_BENCHMARK_PLAN.md) and [ADR 0001](adr/0001-network-topology.md).

## Milestone 6 – Multiplayer productization
**Status: PARTIALLY IMPLEMENTED (prototype).** Interpolation and an online browser client exist; prediction, security controls, LAN hosting documentation and eight-player network measurement remain open.

**Update 2026-12-30:** since this was written, the one-command LAN host and guides, rejoin, limits and own-fighter prediction ([online feel](ONLINE_FEEL.md)) have been delivered. Eight-player network measurement remains open. The list below was not re-audited item by item.

- [ ] Harden selected architecture and room/join workflow
- [ ] Add client prediction, interpolation and reconciliation as needed
- [ ] Implement security controls, disconnect handling and robust errors
- [ ] Validate mixed local/remote players and multiple local controllers per browser
- [ ] Publish browser build and document LAN hosting
- [ ] Profile eight players, explore 12–16 without imposing an arbitrary maximum

**Exit:** reliable multiplayer party game in tested environments.

## Milestone 7 – Polish and future modes

**Status: ACCEPTED by the owner 2026-11-06 (decision 2026-11-02).** VIS-05 work, the arena, placeholder audio and the three game modes are delivered; the online test harness exists except for measured network runs, which need two machines. The owner playtested the modes and accepted them. Deathmatch keeps its current rules until the M10 shrinking-platform identity lands; that is an identity change, not a defect of this milestone. Audio is accepted at placeholder level; real samples and mixing stay deferred.

- [x] VIS05-02 / VIS05-03: measured (`docs/visual/M1_5_VIS_05_REVIEW_2026-11-02.md`), fixed with an integer 2× option and a responsive external HUD (PR #112), Tester re-checked, **owner accepted visually on 2026-11-02**
- [x] Arena: **Ravintola Mesku accepted visually by the owner on 2026-11-02** (PR #118); typed presentation-only manifests with the station as default and Mesku via `?arena=mesku`, station screenshots byte-identical
- [x] Online test harness pieces: real-match server (#111), headless bots (#113), served browser client (#114), online mode fields (#135); **network metrics still need two machines** ([plan](M7_ONLINE_TEST_HARNESS.md))
- [x] Sound technology and placeholder cues: looping chiptune, all 11 cues, mute and volume persistence, gesture unlock (PR #117). Real samples and mixing remain deferred at the owner's request (`M7-AUDIO-MIX`)
- [x] Add Last Man Standing and Deathmatch as independent modes — rules (#121), UI (#122), online mode fields (#124, #135), independent QA (#136); see [game modes spec](M7_GAME_MODES.md)
- [ ] Revisit dedicated hosting and rollback only if measurements justify them

## Milestone 8 - Bots and eight-player matches

**Status: ACCEPTED by the owner 2026-11-06.** Bots, the eight-player cap and the eight-slot UI are merged and independently QA'd; the owner playtested eight players against bots and the ALL BOTS match and accepted them. Eight fighters are supported but **not reliably readable during combat**, which is recorded rather than hidden. Eight-player networked play is approved in principle but its implementation is deferred and unmeasured.

- [x] Local bot opponents with a deterministic, seeded policy and lobby selection (#127)
- [x] Raise the roster cap to eight across codecs, session and server without changing four-player bytes (#128)
- [x] Eight-slot lobby and HUD, with an honest readability report: **not reliably readable during combat** (#129)
- [x] Independent QA of determinism, termination and readability (#130); QA follow-ups fixed (#132, #133)
- [ ] Owner playtest: is eight-player versus bots playable?

**Exit:** the owner can start an eight-player match alone against bots and decide whether it is worth keeping. See [bots and eight players](M8_BOTS_AND_EIGHT_PLAYERS.md).

## Milestone 9 - Results celebration and presentation polish

**Status: ACCEPTED by the owner 2026-11-06.** The owner asked for a victory celebration when a match ends: the winner's name large, then the next two places when more than three players took part. Everything below is merged and independently gated; the owner playtested the result screen and accepted it. Acceptance covers the local results/presentation layer and the online result card with an opt-in rematch; it does not claim production-ready networking or real audio.

- [x] Pure per-mode ranking for the results screen, including draw detection and Last Man Standing elimination order derived from `Knockout` events without touching simulation state (#140)
- [x] Ranked podium reveal on the local results screen: winner name large in the player colour, 2nd/3rd with their metric, 4th-8th compactly, skippable, reduced-motion aware, RESET still works (#143)
- [x] Original P5-P8 fighter silhouettes so eight-player rosters are not recolours (#141)
- [x] RESET button and `Esc` without a page reload, plus online LEAVE (#142)
- [x] Independent Tester gate on #143: PASS WITH LIMITATIONS, full browser suite 100/100, targeted 11/11
- [x] Owner approved the merge on 2026-11-03; merged as `c359e82`
- [x] Small polish package: KO keeps its silhouette and a player-ID badge, retro hit flash keeps its pop on one frame in six, results heading neutral (#144, `0dff4ef`)
- [x] Further polish: procedural victory cue (once per match end, mute-safe) and a compact short-viewport podium that leaves 65% of the canvas visible at 640x360 (#146, `67348f8`)
- [x] Retro art covers P5-P8 and an ALL BOTS match runs unattended for testing (#148, `e431cff`)
- [x] Online result payload, rematch in one process and the online result card (#149, `eeeb084`)
- [x] Milestone accepted by the owner 2026-11-06, with the limits below recorded

**Known limits:** eight fighters remain hard to tell apart in a tight crowd; the local celebration panel covers the middle of the frozen arena; the online client has its own result card but no celebration animation; audio stays at placeholder level. See [results celebration](M9_RESULTS_CELEBRATION.md).

## Milestone 10 - Deathmatch identity

**Status: IMPLEMENTED (2026-11-06); accepted by the owner's declaration of 2026-12-24, no playtest result recorded.** The owner reported that Deathmatch plays almost like Score Brawl and chose a shrinking safe platform as its identity instead of removing the mode.

- [x] Simulation: zone stage as a pure function of tick, outside damage, zone knockout attribution, respawn clamped into the safe range (#156, `e9a90e9`)
- [x] Presentation: visible moving edge, shrink warning, HUD stage and danger state, online client derives the same zone (#156)
- [x] Independent gate: damage cadence, attribution, unchanged Score Brawl and Last Man Standing fingerprints; the clamp and final-tick tests were strengthened after the gate
- [ ] Owner playtest: is the shrinking platform fun, and is the 42 % final width right for eight fighters?

Spec: [M10_DEATHMATCH_ZONE.md](M10_DEATHMATCH_ZONE.md).

## Milestone 11 - Arcade feel (implemented)

**Status: IMPLEMENTED (2026-11-07); accepted by the owner's declaration of 2026-12-24, no playtest result recorded.** Movement **+20 %**, from 1.3 to **1.56 px/tick (93.6 px/s)** with diagonal normalisation (PR #157, `a1fcf0f`); deterministic **hit stop** of 3 ticks (5 on KO) and **knockback** of 2/4/6 px clamped to the arena, with the new state fields optional and canonically omitted (PR #161, `ac81bb5`); KO **camera shake** with reduced-motion suppression and sharper procedural cues (same PR); bots jump, jump-in and occasionally evade (PR #160, `2a902eb`).

- [x] Movement speed +20 %
- [x] Hit stop, knockback and camera/audio punch
- [x] Bot mobility so the new speed does not look static
- [ ] Owner playtest: does it feel right?

## Milestone 12 - Chaos layer (implemented)

**Status: IMPLEMENTED (2026-11-07); accepted by the owner's declaration of 2026-12-24, no playtest result recorded.** One throwable object type and shared station ambience, all deterministic and independent of wall time. More items and arena events came later (see the 2026-12 section below).

- [x] Bottle object: deterministic spawn, pickup/hold/throw/impact/break, strict optional snapshot fields, `grab` input bit (PR #162, `444a4eb`)
- [x] Grab bound to `T`/`I`/gamepad LB; fixed the input buffer that had rejected the new field and broken online input (PR #165, `f346307`)
- [x] Bottle rendering, held object and throw arc plus cues (PR #164, `5d81fd7`)
- [x] Bots pick up and throw with cadence bounds (PR #163, `d19d4f2`)
- [x] Shared train ambience derived from the tick, no damage (PR #173, `fe4fa08`)
- [x] Damaging arena hazards: typed arena rules and the K-kauppa shelf (ADR 0006, PR #177, 7f77512); telegraph and scene wiring in PR #180, cab4cf3
- [ ] Owner playtest: is throwing fun, and is the object rate right?

**Known limits:** four throws per minute in an eight-bot match is modest by design; holding a bottle does not disable punches; no bounce on impact.

## Milestone 13 - Co-op wave mode (implemented)

**Status: IMPLEMENTED (2026-11-07); accepted by the owner's declaration of 2026-12-24, no playtest result recorded.** `ModeId wave` with teams, wave state and `waves-cleared` (ADR 0005, PR #166, `f10d471`), plus selector, lobby team rule and HUD (PR #169, `de7acc4`). The authoritative server now accepts `--mode=wave`: connected humans are players, unclaimed slots are seeded bot enemies, and `serve:match` refuses an empty or enemy-less wave roster with a typed reason (M15-ONLINE-WAVE).

- [x] Teams, no friendly fire, no teammate targeting
- [x] Three waves, countdown, enemy revival at spawn, players never eliminated
- [x] Wave HUD and results
- [x] Online wave: server mode, human/bot team split, deterministic enemy inputs, typed start refusals and a real two-client WS run
- [ ] Owner playtest: is the wave mode fun, and is three waves the right length?

**Known limits:** enemies use the same roster slots with identical stats; no enemy types or bosses. Online wave matches keep the normal 30 s rejoin window for human slots; an expired human slot stays a player fighter with neutral input for the rest of the match. Waves have no dedicated online lobby selector: `online.html` has no mode selector, so the server's `--mode` flag decides.

**Update 2026-12-30:** the limits about identical enemies and the online mode selector are out of date. The online lobby has a mode selector, and [enemy types and a boss](WAVE_ENEMIES.md) were added by N7 (#262).

## Milestone 14 - Eight-player online productisation (part implemented)

**Status: PART IMPLEMENTED (2026-11-07).** Hardening is in; measurement is not.

- [x] Optional `wss` certificates, enforced room codes before slot allocation, connection cap (PR #167, `6684cf3`)
- [x] Message size, rate and failure-budget limits with typed close codes; rejected peers are closed and slots freed (PR #168, `3547b9c`)
- [x] Rejoin window: a dropped player keeps the slot for 30 s and can resume (PR #170, `203cf23`)
- [x] Single-machine eight-player cost measurement: 2,552.8/2,552.3/2,552.1 B canonical snapshots at 10/20/30 Hz, 88.5 B per object, 2.57 % CPU over a 120 s real-time run, peak RSS 119.1 MiB, final state `37312107...` (PR #175, `3c07a63`). Byte counts reproduced exactly on a rerun; timing/RSS vary by machine.
- [ ] **Two-machine network measurement: owner-blocked.** Bandwidth, RTT, jitter, loss and real load stay `NOT_MEASURED` until the owner runs it.

**Known limits:** room code plus player id is the whole rejoin identity, not authentication; no accounts, matchmaking, multi-room hosting or TURN; bots speak plain `ws://` only.

## Milestone 15 - Content and local comfort (part implemented)

**Status: PART IMPLEMENTED (2026-11-07).**

- [x] Pad pairing shown per slot, local pause/resume with `P`, four-human coverage (PR #171, `01673ee`)
- [x] K-kauppa arena in both styles with a telegraph-only shelf event; station and Mesku baselines unchanged (PR #172, `324cc56`)
- [x] Per-slot keyboard remapping for P1-P4 with conflicts, persistence and a live guide (PR #178, 3a530f)
- [ ] More characters (not needed yet)
- [ ] **Real audio samples and mixing: owner-blocked.**

**Known limits:** only the K-kauppa arena has a damaging hazard so far; pad pairing verified with simulated pads only; physical controllers unverified; eight-human crowd readability still needs a playtest.

**Update 2026-12-30:** every arena now has an [event](ARENA_EVENTS.md) (#257, #265), and the audio item was overtaken by the owner's 2026-12-25 choice of generated sounds (#270, no recorded samples). No physical controller result is recorded.

## Graphics track (designer proposal, 2026-11-07)

The owner asked for a graphics improvement evaluable on mobile. Full plan: [GRAPHICS_ROADMAP.md](GRAPHICS_ROADMAP.md).

- [x] G1 Desktop evaluation baseline: 12 captures plus manifest, `npm run visual:matrix` (PR #183, `b84e82b`)
- [x] G2 Fighter readability: compact per-slot markers with a measured contrast threshold (PR #186, `0754061`)
- [x] G3 Hit and knockout feedback: capped sparks, distinct KO cue, reduced-motion safe (PR #190, `c79a14a`)
- [x] G4 Arena depth and background contrast: K-kauppa quieted, station and Mesku unchanged (PR #189, `cfef8ac`)
- [x] G5 Desktop HUD and results layout: no clipping, 14 px minimum, hint on its own row (PR #191, `e72529e`)
- [x] G6 Hazard and zone visual pass: amber arena band vs cyan contracting mode zone (PR #192, `92025a2`)

Touch controls and mobile browser support are not part of the game (owner decision 2026-11-07).

## Long-term phases (designer proposal, 2026-11-06)

The owner set the product direction: **eight players online, up to four locally**, **80 % chaos and 20 % skill**, with *Target Renegade* and *Streets of Rage* as spiritual ancestors. The full plan, including what each phase deliberately excludes, is in [LONG_TERM_PLAN.md](LONG_TERM_PLAN.md).

| Phase | Theme | Gate |
| --- | --- | --- |
| M11 | Arcade feel: movement **+20 %**, hit stop, knockback, camera punch | speed approved; the rest proposed |
| M12 | Chaos layer: throwable objects, station hazards | proposal; needs an object-system ADR |
| M13 | Co-op wave mode "Asemahalli" | proposal |
| M14 | Eight-player online productisation: measurement first, then TLS, room codes, rate limits, rejoin | proposal; blocked on a two-machine measurement |
| M15 | Content and local comfort: more arenas, characters, four-human input, real audio | proposal |

No phase in this table is accepted; each ends with an owner playtest.

That sentence dates from 2026-11-06. The owner's 2026-12-24 declaration accepted the work delivered by then; it is not test evidence.

## December 2026: LAN release, stages N1-N8 and later features

| Work | State | Owner |
| --- | --- | --- |
| Gate G onboarding (#199-#225) | Merged | Accepted 2026-12-24 |
| LAN release 1.0, stages G1-G5 (#217-#232) | Merged | Accepted 2026-12-24 |
| Combat slices, items, fighter and arena art, livelier bots (#235-#250) | Merged 2026-12-24 | Relation to that day's acceptance unclear; no separate acceptance |
| N1-N6: LAN robustness, fighter types, match options, arena events, items, sound (#252, #254, #256-#259) | Merged 2026-12-24 | Relation to that day's acceptance unclear; no separate acceptance |
| N7-N8: wave depth, online feel (#262, #266) | Merged 2026-12-25 | Not covered; no separate acceptance |
| Series, school yard, LAN package, menu polish, network diagnostics, impact effects (#263-#269) | Merged | No separate acceptance |
| Generated sounds, songs, shouts and arena sound (#270, #272, #275) | Merged | Direction chosen 2026-12-25; no acceptance of the result |
| Practice mode, special moves, match statistics (#273, #274, #276) | Merged | First two approved for building 2026-12-26; no acceptance of the result |

Stage details are in the [development plan](DEVELOPMENT_PLAN_SHORT_MID_TERM.md), open items in [current status](CURRENT_STATUS.md) and later goals in the [long-term plan](LONG_TERM_PLAN.md).

## Definition of done

Each milestone needs a reproducible build, test evidence, known limitations and links to measured results. A checked item indicates work committed, **not necessarily independently validated**.
