# TurenkiFight

TurenkiFight is a browser-based, Turenki-themed multiplayer 2.5D arena fighting game with an 8-bit-inspired pixel-art aesthetic. Inspired by the energy of classic arcade fighters (including IK+), but with its own mechanics, art and identity.

[Play TurenkiFight](https://trumppo.github.io/TurenkiFight/). Choose **LOCAL** on the dusk station screen for the Phaser arena and setup controls, or **ONLINE** to create or join a room. Online matches need a separate match server.

**Status (2026-12-30):** playable locally; LAN play is implemented, but no test on physical separate computers is documented. Up to eight fighters and bots, four modes, five arenas, eight costumes with four fighter types and a special move each, items, a practice mode, series of matches, match statistics and the game's own generated sounds and songs. On 2026-12-24 the owner accepted the work delivered until then, including Gate G and LAN release 1.0; this is a declaration, not test evidence. Whether a change merged on that same day came before or after it is not recorded, changes merged on later days are not covered, and neither have a separate acceptance. Actual network performance is not measured. See [current status](docs/CURRENT_STATUS.md).

The authoritative WebSocket match server supports optional TLS/WSS, room codes, connection/rate/message-size limits, rejoin, host handover, authoritative results and opt-in rematch. These controls are not authentication or a capacity guarantee. See the [Gate F hosting guide](docs/GATE_F_HOSTING_GUIDE.md) and [ADR 0001](docs/adr/0001-network-topology.md).

## Local play

Choose **LOCAL**, set the player count and fill each active seat with a human or bot. Humans can enter a display name, choose a fighter and confirm READY. Bots are ready automatically. The lobby also chooses the number of bots, their level (easy, normal or hard), items on or off, [arena events](docs/ARENA_EVENTS.md) on or off, a 1-3 minute match and a single match or a [series](docs/MATCH_SERIES.md) (best of 3 or 5); the online room creator chooses the same for everyone. The lobbies also work with the arrow keys or a gamepad ([controls](docs/UI_POLISH.md)). Once the seats are ready, start the round; **ALL BOTS** still starts a demonstration. **PRACTICE** opens a [practice match](docs/PRACTICE_MODE.md) with no clock or score against an opponent that stands, blocks or fights. Local and online matches draw the same pixel-art fighters. Each fighter has a [type](docs/FIGHTER_ARCHETYPES.md) and, on kick and jump together, a [special move](docs/SPECIAL_MOVES.md). The result card also shows [match statistics](docs/MATCH_STATS.md). Hits have weighted [impact effects](docs/IMPACT_EFFECTS.md) locally and online; the **FX** button beside the audio controls lowers them or turns them off.

## Core vision

- Chaotic, accessible party fighting for friends, both at LAN parties and remotely over the internet.
- Fixed arena camera: everyone sees the same battlefield.
- 2.5D movement: X/Y ground-plane movement and Z jump height, rendered with depth-sorted 2D sprites.
- First arena: **Turengin rautatieasema** (Turenki railway station), a stylized interpretation rather than a scale model.
- Game modes: **Score Brawl**, **Last Man Standing**, **Deathmatch** and **Wave** are implemented; a full tie ends as a draw by owner decision.
- Player count: **eight** is the supported maximum (owner decision 2026-11-03, one `MAX_PLAYERS` constant). Slots 1-4 have keyboard layouts; slots 5-8 are gamepad or bot slots. Eight fighters are supported but not reliably readable in the 640x360 arena during combat, which is a known limitation.
- Arenas: Turengin rautatieasema (default), K-kauppa, Ravintola Mesku, Turengin työväentalo, [Turengin koulun piha](docs/ARENA_SCHOOLYARD.md) and [Turengin sokeritehdas](docs/ARENA_SOKERITEHDAS.md). Choose from the lobby ARENA dropdown (direct links use `?arena=`, for example `?arena=mesku`).
- Browser-only client with keyboard and gamepad support.

## Planned distribution

The static client can be published through **GitHub Pages**. The transport is decided: a central authoritative WebSocket server ([ADR 0001](docs/adr/0001-network-topology.md)). The match server supports operator-provided TLS/WSS and basic abuse limits; room codes are not authentication. No real network performance has been measured. See the [hosting guide](docs/GATE_F_HOSTING_GUIDE.md) for LAN/VPN and public WSS setup boundaries.

## Run locally

```bash
npm ci
npm run dev
```

Retro pixel art is the only supported visual style. `VITE_FIGHTER_CANVAS=expanded` remains an optional retro rendering experiment.

Open the local URL printed by Vite. To check changes, run `npm test`, `npm run build`, and `npm run test:browser` (Playwright browsers may need installation via `npx playwright install chromium`). GitHub Pages publishes the static browser client; it is not a multiplayer server.

## LAN play with one command

**Without installing anything (Windows):** download `TurenkiFight-LAN-win-x64` from the latest `main` run of the **LAN package** workflow (Actions tab, GitHub account needed), extract it and double-click `host-lan.cmd`. It carries the built game, the server and the official Node.js runtime. To build it yourself on Windows: `npm ci && npm run package:lan`, then `npm run test:lan-package`.

**From the source:** Double-click `host-lan.cmd` (Windows) or run `npm ci && npm run serve:lan`. It builds the client, serves it together with the match server on port 8787 and prints the address the other computers open. That address is all they need. For a party, hand out the one-page guide ([suomeksi](docs/LAN_PARTY_GUIDE.fi.md), [English](docs/LAN_PARTY_GUIDE.en.md)); details are in [Quick LAN play](docs/GATE_F_HOSTING_GUIDE.md#quick-lan-play-one-command).

## Serve a real authoritative match

`npm run serve:match` hosts one real match over WebSocket for up to eight players. It reuses the authoritative session and envelope gateway; it is not the benchmark fixture runner and writes no manifest. Add `--mode=score-brawl|last-man-standing|deathmatch|wave` to choose the mode. In `wave`, connected humans are players and every unclaimed slot becomes a deterministic bot enemy; the match needs at least one human and one unclaimed slot. For user-facing LAN/VPN or TLS/WSS internet hosting steps, see the [Gate F hosting guide](docs/GATE_F_HOSTING_GUIDE.md).

```bash
npm run serve:match -- --host=127.0.0.1 --port=8787 --players=4 --snapshot-hz=20
```

| Flag | Default | Meaning |
| --- | --- | --- |
| `--host` | `127.0.0.1` | Bind address. Use `0.0.0.0` to accept LAN peers; a wildcard bind prints no URL. |
| `--port` | `8787` | Bind port; `0` selects an ephemeral port. |
| `--players` | `4` | Claimable slots `P1`..`PN`, 1-8. |
| `--snapshot-hz` | `20` | Snapshot rate: 10, 20 or 30. Ticks stay at 60 Hz. |
| `--start` | `auto` | `auto` starts when every slot is claimed; `manual` waits for an explicit `start` line on stdin. |
| `--rematch` | off | Allow an accepted `rematch` to start another match in the same process, and let players join a free slot on the results screen. If a player is missing, only the host can start the rematch, without them. Without the flag, a rematch request is refused and the one-shot lifecycle stands. |

The command prints exactly one machine-readable ready line on stdout (for example `{"kind":"match-server-ready","url":"ws://127.0.0.1:8787",...}`) and human-readable status on stderr. Type `start` to request an explicit start (the roster must still be full) and `quit` to stop. Ctrl+C/SIGINT and SIGTERM stop the 60 Hz loop and close every socket.

A connection beyond the configured cap is closed before registration with close code `1008`. A disconnect during a match reserves the slot for 30 seconds for the same browser (a stored random token) with the same room code. If the host disconnects or leaves, the host role passes to the connected player in the lowest seat and the match goes on; the room closes (`host-lost`) only when no player is connected or held. The server stays authoritative throughout.

**Security and latency:** without `--cert`/`--key`, `ws://` is unencrypted and should be limited to a trusted LAN/VPN, never exposed to the open internet. TLS/WSS uses operator-managed certificates; room codes and rate limits do not authenticate users. The online client at `/online.html` renders snapshots by interpolation, shows RTT, and shows the authoritative result plus an optional rematch control. F3 or `?diag=1` opens a network diagnostics view that saves a match summary without personal data ([two-computer test, in Finnish](docs/LAN_DIAGNOSTICS.fi.md)). The player's own movement is drawn ahead of the server from the input already sent, while hits, health and everybody else come only from the server ([online feel](docs/ONLINE_FEEL.md)). No real-link performance is claimed.

## Design and project status

- [Current status](docs/CURRENT_STATUS.md)
- [Game design](docs/GAME_DESIGN.md)
- [Technical architecture](docs/ARCHITECTURE.md) and [architecture principles](docs/ARCHITECTURE_PRINCIPLES.md)
- [Development roadmap](docs/ROADMAP.md)
- [M1 acceptance report](docs/M1_ACCEPTANCE_REPORT.md)
- [M1.5 independent visual evidence](docs/visual/M1_5_VIS_05_TESTER_EVIDENCE.md) and [acceptance report](docs/M1_5_ACCEPTANCE_REPORT.md) — accepted with documented limitations
- [M2 independent protocol QA](docs/M2_INDEPENDENT_TESTER_REPORT.md) — PASS WITH LIMITATIONS, not a network test
- [M2 benchmark harness specification](docs/M2_BENCHMARK_HARNESS_SPEC.md) — in-memory correctness only (PR #79), not measured transport performance

The authoritative agent task queue is [`.github/AGENT_TASKS.yaml`](.github/AGENT_TASKS.yaml). Updating it does not automatically launch agents. Merge and milestone approval follow its coordination policy.

## Implemented stack and transport

The game uses TypeScript, Vite, Phaser 3, Vitest, Playwright and GitHub Actions. The transport decision is a **central authoritative WebSocket server** ([ADR 0001](docs/adr/0001-network-topology.md)); a working prototype, an online browser client and headless bots exist. WebRTC DataChannels, signaling and optional TURN remain an evaluated alternative, and no real network measurement has been performed.

## Project principles

Keep simulation deterministic and separate from rendering, networking, input and game-mode rules. Prefer a playable vertical slice over premature feature breadth. Benchmark performance and latency before committing to scaling limits.

## License

- **Code:** [MIT](LICENSE) - use, modify, redistribute and sell, with attribution and no warranty.
- **Art and audio:** [CC0 1.0](LICENSE-ASSETS) - the pixel art, arena art, music, sound effects and screenshots are dedicated to the public domain. No permission and no attribution required.

The split is deliberate: Creative Commons recommends against using its licenses for software, while CC0 fits creative work. The procedural pixel art, effects and music are generated by MIT-licensed code; the generated output is CC0. The decision and its alternatives are recorded in [LICENSE_DECISION.md](docs/LICENSE_DECISION.md).
