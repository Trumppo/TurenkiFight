# M2 session envelope v1 — approved design contract

**Status:** **APPROVED as the design contract by the project owner on 2026-11-01** and **implemented** in PR #94 (`ce8c5a1`) under `src/game/session/**`; independently gated by Tester (PASS WITH LIMITATIONS). Not a transport selection. Baseline at approval: `main` after #41, #43 and #79. Preserve the existing `src/game/protocol/inputFrame.ts` canonical InputFrame; do not add a competing simulation codec.

**Owner decisions recorded 2026-11-01:**
1. **Slot ownership:** one connection **may own multiple player slots** (shared local controllers in one browser). Ownership always comes from trusted adapter context.
2. **Duplicate input for one tick:** **first valid frame wins**; later duplicates for the same player/tick are rejected without mutating accepted input.
3. **Late input:** **rejected**; the tick consumes neutral input for missing players. No retroactive application.
4. **Reconnect:** a reconnect is a **fresh join** with new authorization. No implicit ownership recovery and no reconnect token in v1.

**Addition (LAN-JOIN-ADDRESS-ONLY):** a `join-request` may carry `"playerIds":[],"autoSlot":true`. The authoritative session chooses one free slot (during a running match, only the seat held for that browser's `rejoinToken`) and names it in `join-result`. Room-code checks apply unchanged.

**Addition (LAN-RESULTS-REJOIN):** a `join-request` may carry `"rejoinToken"` (16-64 characters of `A-Za-z0-9_-`, last in canonical order). The browser client makes 128 random bits, keeps them in `localStorage` and sends them with every join. The session binds the token to the granted slot:

- A seat held after a mid-match drop goes only to a join with the same token, by `autoSlot` or by naming the slot. Others get a free slot, or a refusal (`match-started`, or `room-full` on the results screen) until the seat expires and becomes free.
- The token is never sent back, shown to other players or logged. It is not authentication, and without TLS it travels unencrypted. The room code is required as before.
- Two tabs of one browser share the token, so if both drop they may get each other's slot.

Compatibility (version stays 1, the field is optional):

- A client that sends no token still joins and plays. Its held seat can be reclaimed only by naming the slot, as before; `autoSlot` never gives it out.
- A server older than this rejects a join that has the field (`unknown-field`), so update the server and the client together. `serve:lan` serves its own pages; reload any page left open across an update.
**Addition (GATE-G-ONLINE-IDENTITY-CONTRACT, 2026-12-23): names and fighter choice.** Presentation metadata only: it is not part of simulation state, snapshots, events, results, replay fingerprints or hashes.

- Client: `{"version":1,"kind":"identity-request","sequence":n,"playerId":"P2","name":"Liisa","look":"P7"}` (`roomId` optional as elsewhere). `playerId` is an assertion; the gateway rejects a slot the connection does not own (`unauthorized-player`). `look` is one of the eight costumes `P1`-`P8`. A `name` that is not a string, is longer than 64 UTF-16 units, or any other malformed field rejects the message (`invalid-envelope`).
- The session removes control, line-separator, bidirectional-override and lone-surrogate characters, trims and keeps 12 code points. Duplicate names are allowed; the slot ID stays visible. Clients render names as text only.
- Server: `{"version":1,"kind":"identities","players":[{"playerId":"P2","name":"Liisa","look":"P7"}]}` lists every slot that differs from the default (no name, own costume) and replaces the previous list.
- A change clears only that connection's READY. Sending the current value changes nothing.
- A slot freed in the lobby is forgotten. From match start on, identities stay for the fighters, results and rematch. A rejoining client sends its own choice again, so another person taking a held slot replaces the previous name. A slot taken on the results screen drops the previous name after the joiner has received the result.
- Compatibility: the protocol stays version 1 because no existing message changed. `identities` is sent only once someone has a non-default identity, so other rooms keep the previous message stream. An older client ignores the unknown kind and reports a non-fatal protocol detail. A newer client on an older server gets a non-fatal `unknown-kind` error and plays with default names. The LAN host serves client and server from one build.

**Addition (LAN-ONLINE-BOTS): bots in online rooms.**

- The initial host join's `roomConfig` may end with `"botCount":n`, `1 <= n < playerCount` (wave: `n <= playerCount - 2`, else `room-config-refused`). It is left out when there are no bots, so such rooms keep the previous bytes; `"botCount":0` is non-canonical.
- Client: `{"version":1,"kind":"bots-request","sequence":n,"botCount":k}`, `0 <= k <= 7` (`roomId` optional). Host only (`host-only`), in the lobby only (`not-in-lobby`), at most one bot per seat without a human, one fewer in wave (`invalid-bot-count`). It does not clear READY.
- Server: `lobby-state` and the `match-end` result may carry `"botPlayerIds"`, only when there are bots. In `lobby-state` they are also listed in `playerIds` and `readyPlayerIds`; the result marks the ranked fighters the server played.

Behaviour decisions:

- Bots are not connections. They take the highest seats that no human claims or holds, up to the requested number, so `playerCount` is the number of fighters, humans and bots together (at most 8).
- A late guest gets a seat without a bot first. When there is none, the guest replaces a bot, in the lobby or on the results screen; the bot returns when a seat frees.
- A seat held for a dropped player is never given to a bot, also not by a rematch. A player who leaves mid-match leaves an idle fighter as before; no bot takes it over before the next match.
- Bots are always ready, have no name or chosen costume (they wear the seat's own) and survive rematches.
- Wave: room bots fight on the humans' side. Unclaimed seats without a bot are the enemies, and at least one is always kept.
- The server alone drives bots with the deterministic `botInput` policy and a fixed seed; client input for a bot seat is `unauthorized-player`.
- `serve:match --start=auto` counts bots as taken seats, so a room created with a full set of bots starts at once. The LAN host starts on HOST START.
- Compatibility: the protocol stays version 1 and all fields are optional. A server older than this rejects `botCount` and `bots-request`; an older client rejects `lobby-state` and `match-end` that list bots. The LAN host serves client and server from one build; reload a page left open across an update.

**Addition (LAN-RETURN-TO-LOBBY): back to the lobby after a match.**

- Client: `{"version":1,"kind":"lobby-request","sequence":n}` (`roomId` optional). Host only (`host-only`), on the results screen of a rematch-enabled session (`not-in-results`, `rematch-disabled`).
- Server: `{"version":1,"kind":"lobby-return"}` to everyone, followed by `roster` and `lobby-state`. Clients drop the finished match's snapshots and result. The next `match-start` carries the next `matchId`, and its `startTick` carries on from the previous match, so input ticks never go backwards.
- Client: `{"version":1,"kind":"room-config-request","sequence":n,"roomConfig":{...}}`, the same object as in the initial join. Host only, in the lobby only (`not-in-lobby`). It is refused (`invalid-room-config`) if a human or a held seat would fall outside `playerCount`, or if humans, bots and (in wave) one enemy do not fit. A change clears every READY; an unchanged configuration does nothing.

Behaviour decisions:

- Seats, names and costumes stay. Nobody is ready.
- A seat held for a dropped player stays held in the lobby until they return with their rejoin token or the 30 s window ends. A free-for-all cannot start over it. A wave match or a rematch may, and then releases it.
- With `serve:match --start=auto` a room that has returned to its lobby waits for HOST START, so it can be changed.
- Compatibility: version stays 1. A server older than this rejects both requests (`unknown-kind`); an older client ignores `lobby-return` as unknown and cannot follow the room. The LAN host serves client and server from one build.

**Addition (LAN-REMATCH-STATE-RESET): a later match starts from a clean slate.**

- The tick keeps counting across matches, so the snapshot state of a later match carries `startTick`, the tick that match was created at. It is omitted when 0, so a room's first match (started from its first lobby) and local play keep their previous bytes. A value above `tick` or below 0 is rejected.
- Everything a match schedules counts from there (`tick - startTick`): the Deathmatch zone, arena hazards, item spawns, bot decisions and the matching client presentation.
- Compatibility: version stays 1. A client older than this rejects the snapshots of a later match (unknown field). The LAN host serves client and server from one build; a page left open over a server update has to be reloaded once.

**Addition (LAN-MATCH-START-POLISH):**

- A room's first match, and a match after the lobby, now open in phase `countdown` (180 ticks), as rematches already did. `match-start.startTick` is the first countdown tick; input during the countdown moves nobody. No message changes.
- Bots are seeded per match from the fixed base seed and the room's `matchId`, so each match of a room plays differently and the same history repeats. Match 1 keeps the base seed. Local play is unchanged.
- The session option `openingCountdown: false` is for benchmarks and transport tests whose tick references start in `fighting`. No server command exposes it.

**Addition (LAN-ROBUSTNESS-N1): every game event reaches the client.**

- A snapshot carries the events of its own tick only. A client that adds `?events=1` to the socket address also gets, before each broadcast snapshot, `{"version":1,"kind":"events","tick":T,"events":[...]}`: every event since the previous snapshot, up to and including tick `T`, in order, once. The list may be empty.
- Simulation, snapshots and the client envelope are unchanged. The snapshot's own events stay in it, so a client uses either the message or the snapshot, not both.
- Events from a time when a client had no connection are not replayed to it; a rejoining client can get the few since the last broadcast snapshot.
- Compatibility: version stays 1. An older server ignores the query, and the client then reads state changes as before. An older client never sends the query and is sent no new message.

5. **Tick/sequence exhaustion:** reject and require session reset; never wrap silently.

These decisions approve the contract only. Transport choice (WebSocket vs WebRTC), authentication provider, encryption and production deployment remain separate gates.

## Trust boundary
The transport adapter supplies a **trusted** `connectionId` from connection state, never from client JSON. Session manager resolves `connectionId -> playerId(s)` via `SessionRoster`. Client-supplied `playerId` is an *assertion to verify*, not authority. No client may choose host status, room ID or authoritative tick.

## Envelope shape
Define a separate transport-level envelope with a `version: 1`, `kind`, `sequence` and `targetTick` where applicable. Room/session ID is bound to the trusted connection context; a client-provided room identifier, if present for diagnostics, must match the bound room. Payload for gameplay is the existing canonical v1 InputFrame representation after validation. A transport adapter decodes bytes, enforces a pre-parse limit, checks kind/version, and forwards trusted connection context plus validated payload to `AuthorizedSessionIngress`.

Suggested client kinds: `join-request`, `leave-request`, `input`, `ping`. Suggested server kinds: `join-result`, `roster`, `match-start`, `snapshot`, `events`, `error`, `pong`. These names are **not yet a frozen wire schema**. Keep authority/control messages separate from simulation frames.

## State machine and transitions
- `LOBBY`: first successful join is host; other connections may claim available local slots only after server approval; host-only explicit start, no ready state in M1.
- `STARTING`: freeze roster for countdown, establish initial tick and deterministic seed; reject premature gameplay frames.
- `RUNNING`: accept only owned player input with valid sequence/tick bounds; missing input is neutral at consumption; never replay a submitted action twice.
- `RESULTS`: match clock ends at exactly 7,200 active ticks; accept no new combat actions; host may initiate a new match after reset.
- `CLOSED`: revoke ownership, queued frames, sequence state and room resources.

Host disconnect: do not silently transfer host authority. Until explicit host-migration design exists, terminate or return to lobby with a documented host-lost result. Reconnect must not automatically recover revoked ownership without a fresh, server-validated capability.

## Input acceptance order
1. Check raw byte length and per-connection rate quota **before** parsing.
2. Parse strict versioned envelope; reject unknown kinds, duplicate fields if decoder supports detection, invalid number ranges and extra fields.
3. Resolve authenticated/bound connection and room, reject cross-room messages.
4. Resolve player slot ownership via roster; reject spoofed or unassigned IDs.
5. Validate monotonically increasing per-connection sequence and bounded `targetTick`; reject stale, far-future and duplicate frames.
6. Decode canonical InputFrame and ensure its player list exactly matches the authorized slots for this message.
7. Submit to deterministic session buffer; first-valid frame wins. Consume once at each authoritative 60 Hz tick.
8. Emit snapshot/events with authoritative tick and stable ordering; client input never overrides authoritative score/state.

## Decisions settled before implementation (2026-11-01)

- **Multiple local players per connection:** approved. One envelope may carry inputs for every slot owned by that connection; ownership is verified against trusted roster context.
- **Duplicate submissions:** first valid frame for a player/tick wins; later duplicates are rejected without side effects.
- **Late input:** rejected; missing players use neutral input at tick consumption.
- **Reconnect:** fresh join with fresh authorization; no implicit token-based recovery in v1.
- **Tick overflow and sequence exhaustion:** reject and require session reset; never wrap silently.

## Still open, to be defined from evidence

- Numeric byte and rate quotas, derived from codec limits and measured benchmarks rather than arbitrary thresholds.
- JSON duplicate-key rejection: `JSON.parse` accepts duplicates; a strict decoder or canonical byte-level check is required only if this becomes a security guarantee.
- Pre-parse byte quotas, parse-time budget, per-room queue size and maximum room count must be bounded independently.

## Required independent tests
| Case | Expected outcome |
| --- | --- |
| Valid owned player input | accepted exactly once on target tick |
| Client claims another player or host | denied without state mutation |
| Input from connection bound to another room | denied |
| Same sequence or target tick replay | denied; first valid frame wins for that player/tick |
| Late input | rejected; neutral input used at consumption |
| Unknown version, kind or extra fields | denied |
| Oversized packet / input flood | rejected before unbounded allocation |
| Disconnect then stale input | denied; queue and sequence revoked |
| Rejoin without fresh authorization | denied; reconnect is a new join |
| Four-player 7,200-tick scripted match | deterministic identical state and event fingerprints |
| Host leaves during countdown or match | explicit documented transition, no accidental host migration |
| Same canonical inputs over WS and WebRTC adapters | identical simulation results, transport-independent |

## Implementation slices and owners
1. **Designer:** contract approved 2026-11-01 (ownership, duplicates, late input, reconnect, exhaustion); quotas still to be derived from measurements.
2. **Gameplay:** transport-neutral decoder and adapter interface in a separate PR, with trusted identity injected by the adapter. No sockets in this slice.
3. **Tester:** adversarial negative cases, fuzz corpus, cross-room and replay checks; report exact SHA.
4. **Graphics:** no protocol file ownership.

**Release gate:** green unit/build/browser CI + independent Tester report; merge follows the current agent PR policy after required checks/review pass. This contract does not claim authentication, online multiplayer or a topology decision.
