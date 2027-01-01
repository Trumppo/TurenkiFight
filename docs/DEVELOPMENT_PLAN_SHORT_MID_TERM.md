# TurenkiFight: short- and medium-term development plan

**Updated:** 2026-12-30
**Status:** Planning document; it does not itself approve new product scope or accept a milestone.

## Where we are (2027-01-01)

See [current status](CURRENT_STATUS.md) for what was merged after 2026-12-30. The owner asked on 2027-01-01 for implementation to continue; the fighter introduction and victory pose from the [work packages](TURENKI_FIGHT_FUTURE_PACKAGES.md) are merged in PR #321 (look approved by the owner, not milestone acceptance).

## Where we were (2026-12-30)

- Gate G and LAN release 1.0 were accepted by the owner's declaration of 2026-12-24
  ([decision](GAME_DESIGN_DECISIONS.md#owner-decision-2026-12-24-work-so-far-accepted-development-continues)). It is
  not test evidence.
- Stages N1-N6 were merged on 2026-12-24, the day of that decision; the records do not show whether they came before or
  after it. N7, N8 and the later features were merged on 2026-12-25 or later and are not covered by it. None has a
  separate owner acceptance; see [next stages](#next-stages-planned-2026-12-24).
- On 2026-12-30 the owner reported a small playtest and that the game seems good, and separately mentioned the
  different character animations and the special moves. No detailed results or separate acceptance were given.
- Network performance is `NOT_MEASURED`.

Open items and suggested next steps are in [current status](CURRENT_STATUS.md). No new stage is planned or approved
here. **Everything outside this section and the next-stages section is history**, kept as written.

## History: direction and baseline (2026-12-23)

The immediate goal is the owner playtest of the entry screen (#211) and the local roster (#212). Online identity follows that playtest. Keep M1 and M1.5 accepted baselines intact. Do not build a Hetzner test platform now: GitHub Actions already runs remote CI. Keep external-network performance claims out of scope; unmeasured values remain `NOT_MEASURED`.

## History: step status (2026-12-23)

| Step | State |
| --- | --- |
| S1 title/menu | Merged (#199), then replaced by the LOCAL / ONLINE station entry (#211) |
| S2 owner playtest | **Next** |
| S3 retro-only | In `main`; PR #196 closed |
| M1 local identity and READY | Merged (#212); no independent review recorded; owner playtest pending |
| M2 online identity contract | Implemented, in review with M3 (stage G2) |
| M3 online identity UI | Implemented, in review; owner playtest pending |
| M4 Gate G acceptance | Owner decision, pending |

The sections below keep the original scope and acceptance criteria. Where they describe the November menu or a not-yet-merged step, the table above is current.

### Decisions and status (not interchangeable)

- **Owner-approved direction:** retro title/start screen; LOCAL FIGHT / CREATE ROOM / JOIN ROOM; existing chiptune after a user gesture; presentation-only player names/looks with stable P1–P8 IDs; READY before host start for local and online play. See [Gate G onboarding specification](GATE_G_ONBOARDING_FLOW.md).
- **Owner-approved visual direction:** retro-only style; see [retro-only plan](RETRO_ONLY_MODE_PLAN.md).
- **Designer proposals, not separately approved:** local P1 host rule and automatic READY for bot slots. Keep these visibly marked as proposals until confirmed.
- **Implemented code:** tracked by merged PRs and the live task queue, not by this plan. Gate G remains pending owner playtest and acceptance.
- **Network architecture:** do not change or claim a benchmark-based selection in this plan. Existing network documents contain conflicting status statements; reconcile them before any future transport comparison or decision.

## Goal: LAN party release 1.0 (set 2026-12-23)

A host on a Windows PC double-clicks one file, friends open the printed address, and an evening of matches runs without anyone touching a terminal or restarting the server.

| Stage | Done when |
| --- | --- |
| G1 Host and join | One command serves the game; joining needs only the address; a new match starts without a restart |
| G2 Identity | Names and fighter choice are synchronised and shown in lobby, HUD and results |
| G3 Same game online | Online matches use the same fighters, arenas and modes as local play, with sound and volume controls |
| G4 Holds an evening | An automated soak runs 50 consecutive matches with 8 clients, including leave and rejoin, without a crash, stuck lobby or desync |
| G5 Ready to hand out | A one-page Finnish and English guide; the host works from a fresh clone; gamepad and keyboard paths covered by tests |

Work runs in parallel where file ownership allows. Automated evidence does not replace the owner's play session: release acceptance stays an owner decision, and real-network performance stays `NOT_MEASURED` until measured.

### Status 2026-12-23 (history)

Since then: the owner accepted LAN release 1.0 on 2026-12-24 without recorded physical checks, and the follow-ups
about the busy port, online bots, return to lobby, lost events and delayed input were addressed by later pull requests
(#231, #232, #252, #266).

G1-G5 are implemented and merged in `main` (PRs #217-#229) with CI and independent Tester review. **Release 1.0 is not accepted.** Open: owner play session on two or more physical computers; Windows firewall prompt, physical gamepad and audible sound checks; real-network performance (`NOT_MEASURED`). The older step table and LAN list below are history.

Known follow-ups: flaky browser tests under load (`online-mode` approach logic, `online.spec` one-minute match); `serve:match` crashes with a stack trace when its port is busy; bots in online rooms; returning to the lobby to change mode or arena without the host leaving; events between snapshots; input tolerance on high-latency links.

## LAN play first (owner direction 2026-12-23)

Goal: a static HTML client backed by one small server application, playable locally or over a LAN. This section takes priority over the order below. The owner asked for development to continue without per-step approval or owner testing; designer recommendations apply unless a decision is truly blocking. Gate acceptance is still not claimed.

Owner choices: one player per computer in LAN play; joiners need only the host address (no room code on the trusted LAN); merge after green CI and independent Tester review.

Transport stays the authoritative WebSocket server ([ADR 0001](adr/0001-network-topology.md)). A browser page cannot listen for connections, so a browser-only variant would need WebRTC plus signaling; that is not planned unless the owner reopens the ADR.

1. `LAN-HOST-ONE-COMMAND`: one command serves the built client and the match server on one port and prints the LAN address.
2. `LAN-JOIN-ADDRESS-ONLY`: open the address, create or join; no server URL or room code to type, free slot picked automatically.
3. Online names and fighter choice (M2, M3 below).
4. Local fighter art in online matches.

## Short term — finish onboarding and playtest

### S1. Title flow, regression tests and presentation fixes (merged)

- **Objective:** ship the title/menu route without regressing the existing game, browser harnesses, audio, or visual layout.
- **Rationale:** PR #199 deferred Phaser startup until LOCAL FIGHT, which invalidated legacy browser-test assumptions; testing also exposed duplicate audio controls and HUD/scale issues.
- **Dependencies:** owner-approved Gate G scope; integration PRs #199, #204 and #206. PR #205 (test-task scope update) is merged.
- **Files / ownership:** Graphics: `index.html`, `src/main.ts`, `src/style.css`, `src/game/presentation/**`, `public/assets/**`; Tester: `tests/browser/**/*.spec.ts`, `tests/browser/**/*.ts`; Designer coordinates integration and task docs. Preserve these boundaries when resolving the PR chain.
- **Out of scope:** local/online identity protocol, combat or simulation changes, new music, arena redesign, Gate G acceptance.
- **Acceptance:** fresh load is title-only with no match canvas; gesture opens the menu and unlocks existing music; LOCAL FIGHT enters the old local flow; CREATE/JOIN use existing routes; only one audio-control set exists; 640×360 and 1280×720 checks pass; full required unit/build/browser/game-harness/retro-visual CI passes on the final integrated SHA; no gameplay assertions are skipped or weakened.
- **Integration:** #206 and #204 were incorporated into [#199](https://github.com/Trumppo/TurenkiFight/pull/199), merged to `main` at `9ce7f12`.
- **Owner decision gate:** implementation scope is already approved. Owner performs the local playtest after integration; that playtest is not delegated to CI.

### S2. Owner playtest and short defect-fix loop

- **Objective:** verify the merged onboarding experience in the intended desktop browser and record reproducible defects.
- **Rationale:** automated browser checks cannot replace the requested Gate G owner playtest.
- **Dependencies:** S1 merged with green required checks.
- **Files / ownership:** initial report in `docs/visual/GATE_G_TITLE_SCREEN_QA.md` or a focused follow-up QA note; fixes remain with Graphics, Gameplay or Tester according to file ownership.
- **Out of scope:** declaring Gate G accepted, identity/READY completion, or changing approved design from an unrecorded observation.
- **Acceptance:** owner checks fresh load, keyboard/pointer activation, title → menu, LOCAL FIGHT, CREATE/JOIN routing, audio after gesture, and desktop layouts; any defect has steps, expected/actual result and browser details. Follow-up code receives the relevant CI and independent review.
- **Risk:** environment-specific audio/input behavior or confusing route transitions may not reproduce in CI.
- **Branch / PR:** defects get small scoped worker PRs with `GRAPHICS:`, `LOGIC:` or `TESTER:` prefix and task marker; no code change if no defect is observed.
- **Owner decision gate:** owner decides whether to accept this onboarding slice or request changes. Acceptance of the slice does not by itself accept Gate G.

### S3. Integrate the retro-only PR against current main and title flow

- **Objective:** bring PR #196 onto the current baseline without losing title/onboarding behavior or retro-only intent.
- **Rationale:** its green checks are from a stale base; the PR has broad presentation/test changes and semantic conflicts are likely.
- **Dependencies:** S1 integrated first, so both changes are reviewed together against current behavior.
- **Files / ownership:** Graphics owns PR #196's presentation/assets/visual tests; Designer reviews `README.md`, `docs/GAME_DESIGN_DECISIONS.md`, `docs/GRAPHICS_ROADMAP.md`, `docs/RETRO_ONLY_MODE_PLAN.md`, `src/game/presentation/OnlineScene.ts` and `.github/AGENT_TASKS.yaml` integration; Tester independently validates.
- **Out of scope:** simulation/protocol changes, new visual style, broad art direction changes, Gate G acceptance.
- **Acceptance:** resolve conflicts semantically; preserve title flow and current user-approved design; remove only active classic-style paths; `npm test`, build, full browser suite, game harness and retro visual QA pass on final candidate SHA; no check bypass.
- **Risk:** stale branch plus shared files, deletion of current docs/tasks during conflict resolution, and large regression surface.
- **Branch / PR:** update `graphics/retro-only-mode` from current main on a dedicated integration branch; retain `GRAPHICS:` PR #196 or replace it with a reviewed successor PR. Re-run all relevant checks; do not rely on the old green run.
- **Owner decision gate:** retro-only direction is approved, but the owner reviews the integrated visual result. Merging does not mark M1.5 or another milestone newly accepted.

## Medium term — finish Gate G readiness and identity

### M1. Local identity and READY barrier (`GATE-G-LOCAL-IDENTITY-READY`)

- **Objective:** give local slots per-slot display names and existing character looks, then require each active human seat to READY before host start.
- **Rationale:** stable slot IDs remain useful internally, while names/looks improve player recognition and an explicit barrier confirms local setup.
- **Dependencies:** S1; existing local setup/lobby and character-look infrastructure.
- **Files / ownership:** Graphics: `index.html`, `src/game/presentation/StationScene.ts`, `src/style.css`, `tests/browser/lobbyIdentity.spec.ts`; Gameplay reviews any normalized-input/simulation boundary change.
- **Out of scope:** modifying P1–P8 IDs, simulation state/hashes, scoring, online protocol, accounts, new characters/modes.
- **Acceptance:** names/looks are editable and safe text; identity persists per slot; active humans READY; clear start-block reason; lobby/HUD/results show alias plus slot marker; identical inputs produce identical simulation snapshots/hashes regardless of presentation metadata; keyboard access and layout tested.
- **Risk:** screen density, keyboard focus conflicts, unsafe text, and an incomplete roster becoming a dead end.
- **Branch / PR:** `graphics/gate-g-local-identity`; `GRAPHICS:` PR with `Task: GATE-G-LOCAL-IDENTITY-READY`; Tester independently covers behavior.
- **Owner decision gate:** local human READY is approved. Bot auto-ready and P1 host behavior remain proposals; confirm or explicitly accept the proposed behavior before implementation relies on it.

### M2. Online identity contract (`GATE-G-ONLINE-IDENTITY-CONTRACT`)

- **Objective:** synchronize room-scoped name/look metadata through server authority and clear only the changed participant's READY state.
- **Rationale:** client-controlled identity must not change stable slots or leak into deterministic simulation, and READY must remain authoritative.
- **Dependencies:** S1; verify Gate F room/READY contract is merged and current before claiming this task; M1 local UI is not a protocol dependency unless the owner chooses to sequence it that way.
- **Files / ownership:** Gameplay: `src/game/session/sessionEnvelope.ts`, `src/game/networking/wsMessages.ts`, `src/game/networking/wsSessionClient.ts`, `src/game/networking/onlineMatchController.ts`, `server/ws/authoritativeWsSession.ts`, related session/server tests.
- **Out of scope:** accounts, persistent profiles, matchmaking, multi-room, simulation changes and network performance claims.
- **Acceptance:** only the connection's claimed slot may update; server validates bounds/allowed looks; authoritative metadata is broadcast and supported reconnects retain it; changing identity clears only that participant's READY; host start remains blocked correctly; hashes/replay/snapshots remain unchanged; malformed data is rejected.
- **Risk:** untrusted text, stale-client compatibility, reconnect identity mismatch and accidental protocol-to-simulation coupling.
- **Branch / PR:** `gameplay/gate-g-online-identity`; `LOGIC:` PR with `Task: GATE-G-ONLINE-IDENTITY-CONTRACT`; Tester independent protocol and determinism review.
- **Owner decision gate:** identity/READY behavior is approved. Maximum name length and duplicate-name policy remain implementation details for review, not decisions already made.

### M3. Online identity UI (`GATE-G-ONLINE-IDENTITY-UI`)

- **Objective:** expose identity controls in create/join flows and display server-authored identity in lobby, match HUD and results.
- **Rationale:** the contract is only usable when every participant can set and recognize their own identity.
- **Dependencies:** M2 contract merged; agree field/interface ownership before parallel UI work.
- **Files / ownership:** Graphics: `online.html`, `src/online.ts`, `src/game/presentation/OnlineScene.ts`, `src/style.css`, browser E2E additions. Gameplay owns contract fields and server/client semantics.
- **Out of scope:** simulation IDs, account profiles, matchmaking, unrelated lobby redesign or new modes.
- **Acceptance:** host and guest configure their own slot; both browsers show the same authoritative name/look/READY; edits visibly clear READY and block host start; match/results show alias plus stable slot; malformed/overlong text cannot become markup; determinism remains unchanged.
- **Risk:** UI/contract mismatch, duplicate-name ambiguity and desktop layout density.
- **Branch / PR:** `graphics/gate-g-online-identity`; `GRAPHICS:` PR with `Task: GATE-G-ONLINE-IDENTITY-UI`; independent two-client browser E2E.
- **Owner decision gate:** approved identity/READY behavior; visual treatment and final label fit are reviewed in owner playtest.

### M4. Gate G playtest and acceptance

- **Objective:** test the integrated start, local setup, online room, identity and READY flows and record the owner's verdict.
- **Rationale:** only an owner playtest can establish whether the requested product flow is understandable and acceptable; CI cannot make that product decision.
- **Dependencies:** S1–S3 as applicable and M1–M3 implementation/checks complete.
- **Files / ownership:** Designer prepares a dated report in `docs/` with exact build/commit and owner findings; no implementation file changes by default.
- **Out of scope:** inferring acceptance from merged PRs, green CI, or automated tests.
- **Acceptance:** owner explicitly accepts Gate G or records concrete follow-up direction; preserve any documented limitations.
- **Risk:** test environment and network behavior may differ from CI; do not turn a local browser observation into a general performance claim.
- **Branch / PR:** documentation-only `DESIGNER:` PR with the primary Gate G task ID if a report is committed.
- **Owner decision gate:** explicit owner verdict is required. Gate G remains pending until then.

## Deferred / explicitly not planned now

- No Hetzner runner/test platform: GitHub Actions already offloads full CI; revisit only for a concrete multiplayer-network test need, a demonstrated CI bottleneck/cost issue, and an isolation plan for the Telegram-bot VM.
- No new music, matchmaking/accounts, arena overhaul or changes to the accepted M1/M1.5 baselines.
- No new transport measurement or WebSocket/WebRTC selection work in this plan. Before any such task, reconcile the contradictory status in `docs/OPENCODE_HANDOFF.md`, `docs/ROADMAP.md`, `docs/GAME_DESIGN_DECISIONS.md`, `docs/NETWORK_BENCHMARK_PLAN.md` and `docs/adr/0001-network-topology.md`; do not report network metrics that were not measured.

## History: PR checkpoints

**Checkpoint (2026-12-16):** The integrated title/menu commit `9ce7f12` passed [main CI](https://github.com/Trumppo/TurenkiFight/actions/runs/43627146476) and the [Pages workflow](https://github.com/Trumppo/TurenkiFight/actions/runs/43627146587). S2 (owner playtest) is next; the identity/READY slices remain separate.

Historical checkpoint 2026-11-14 (live PR metadata checked; latest completed CI runs are from 2026-11-13): PR #205 is merged. PRs #199 (title/menu), #204 (browser regressions) and #206 (audio/HUD integration) remain open. PR #206 targets the Tester branch; its latest reported run has `game-harness` failed, `retro-visual-qa` failed, and `browser-smoke` cancelled after its 20-minute limit, while `quality` and task validation passed. PR #204's latest completed checks are not green. These results are not acceptance evidence for the fully integrated final SHA; investigate and rerun after fixing the failures. PR #196 remains open and based on stale main. Recheck live PR state before acting; this paragraph is a checkpoint, not a status guarantee.

## Alternative to consider later: browser-to-browser LAN play (WebRTC)

Recorded 2026-12-23 at the owner's request. **Not scheduled and not approved for implementation**; the WebSocket LAN host stays the current path ([ADR 0001](adr/0001-network-topology.md)).

- Idea: the host's browser runs the authoritative match and other browsers connect to it over WebRTC data channels, so nobody runs a server program. The page can be served from GitHub Pages.
- Signaling is still needed: players exchange codes or QR codes by hand (one round trip per joiner), or a hosted signaling service automates it and requires internet access.
- Risks: a direct connection may fail on some LANs; the match ends if the host closes the tab; a background host tab may be throttled and slow everyone; a new transport needs its own tests.
- Existing basis: the M2 WebRTC prototype. It is not a playable multiplayer mode.
- Revisit when "nobody installs or runs anything" matters more than the cost above. Choosing it requires a new owner decision and an ADR update.

## Next stages (planned 2026-12-24)

The owner accepted the work so far and asked for development to continue with new steps, phases and features
([decision](GAME_DESIGN_DECISIONS.md)). This section supersedes the earlier "next" items above. The order and
contents are designer recommendations; each stage is delivered in small reviewed pull requests.

| Stage | Contents | Done when | Merged (2026-12-30) |
| --- | --- | --- | --- |
| N1 LAN robustness | Clear message when the port is busy; game events between snapshots are not lost online | Tests cover both; no stack trace for a busy port | #252 |
| N2 Fighter archetypes | The approved balanced / fast / heavy / reach types for the eight fighters, as data; shown at fighter choice | Deterministic, balance measured in bot matches, no type dominating | #256 |
| N3 Match options | Bot count and difficulty, items on or off, match length, chosen in the local and online lobby | Every option reaches the match and is shown to all players | #258 |
| N4 Arena identity | One telegraphed hazard or event each for the station, the workers' hall and Mesku | Readable warning, bots avoid it, can be switched off | #257 |
| N5 More items | Further melee and throwable items as data plus art | A new item needs one table row and one sheet row | #259 |
| N6 Sound | Own synthesized sounds for throws, guard, hits by weight and results; mix pass | No sample without a recorded licence | #254; sounds replaced by #270 |
| N7 Wave mode depth | Enemy types and a boss on the last wave | Three waves stay winnable alone with bots | #262 |
| N8 Online feel | Prediction of the own fighter and tolerance for delayed input | Deterministic authority unchanged; measured on one machine with added delay | #266 |

Merged means in `main`. N1-N6 (#252, #254, #256-#259) were merged on 2026-12-24, so their relation to that day's
acceptance is unclear; N7 and N8 (#262, #266) were merged on 2026-12-25 and are not covered by it. None has a separate
acceptance. N8 was measured on one machine with artificial delay
([online feel](ONLINE_FEEL.md)); that is not a network result.

Also merged since: series of matches (#264), school yard arena (#265), LAN package (#263), menu and result polish
(#267), network diagnostics (#268), impact effects (#269), generated sounds, songs and arena sound (#270, #272,
#275), practice mode (#273), special moves (#274) and match statistics (#276).

The 2026-12-24 text listed for later, each needing its own design: per-fighter special moves, more arenas,
browser-to-browser play. Special moves (#274) and the school yard (#265) have since been delivered;
browser-to-browser play is not approved.

## History: sound quality (owner feedback 2026-12-24)

Answered on 2026-12-25: the owner chose the project's own generation
([decision](GAME_DESIGN_DECISIONS.md#owner-decision-2026-12-25-the-game-uses-the-projects-own-generated-sounds-and-songs)).
The original question was:

The single-tone synthesized cues are not good enough. Before further audio work, compare the routes on a few
representative sounds (punch, heavy hit, throw, knockout, music) and let the owner choose by listening:

1. Free CC0 sample packs.
2. A paid sound pack, after checking that its licence allows distribution in a public repository.
3. Richer generation of our own: layered noise, envelopes and filters instead of single tones.
