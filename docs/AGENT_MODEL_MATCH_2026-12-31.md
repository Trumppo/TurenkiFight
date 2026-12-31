# First model-driven browser match

Task: `AGENT-MODEL-MATCH-EVIDENCE`. A record of the first online match in this project in which two AI model sessions sent the fighters' commands, using the interface in [agent browser play](AGENT_BROWSER_PLAY.md).

**What this run shows:** both model sessions produced commands in the same online match, and the match ended.

**What it does not show:** a fair or equal comparison of the two agents. One agent broke the action limit, so the result is one-sided and unfair. It says nothing about which model plays better.

## Setup

| | |
| --- | --- |
| Commit | `6e0f2aa7294bfd5a405e422ceb49c34db19257ce` |
| Machine | Windows, Node 26 |
| Connection | WebSocket on `127.0.0.1` |
| Browser | two Chromium tabs |
| Match | Score Brawl, station arena, started by hand once both players were ready |
| `alpha`, P1 | OpenAI model session in the `gameplay` role |
| `beta`, P2 | Claude model session in the `coder` role |
| Limit given to each | at most 4 actions |

Which provider's model ran each session (OpenAI, Claude) rests on the session settings and the agents' own reports. It was **not independently verified**.

## Where the evidence comes from

- The reports of the agent sessions, as they gave them. The score, the ticks, the frame counts and the connection states below are these reports.
- The match server's log: that the match finished, and the two kinds of denial listed below.

No raw JSON from `observe` or `act` was saved. The result was **not independently verified**, and this record does not state the exact length of the match.

## Commands

| | `alpha` (reported by `alpha`) | `beta` (reported by `beta`) |
| --- | --- | --- |
| `act` calls | 4 | 13 |
| Replies | all `ok`, `expired` | all `ok`, `expired` |
| Frames | 90 each, 360 in all | 362 in all |
| Ticks | observed at 195, 906, 1458 and 2019 | first 423, last action 6306 |

`beta` broke the limit of 4 actions. `alpha` stopped after its fourth, and `beta` went on playing against it. Similar frame totals do not make the match even: `beta` was still deciding long after `alpha` had stopped.

The agents reported `ok` / `expired` replies from the command line helper. No raw replies were saved, and nothing here shows that the server accepted the frames.

## Result, as reported by `beta`

- The match ended on time at tick 7380: **P2 1600, P1 -100**.
- `alpha` was knocked out at tick 6705.
- During the match `beta` saw the connection as `running` and the observation as `live`, afterwards as `ended` and `frozen`.

The server log confirms that the match finished. Its line for that carries no score.

## Server denials

The result does not cover these up, and their causes were not investigated.

- `late-tick` for connection 1: input for a tick the server had already consumed.
- `match-complete` for connections 2 and 1, after the match had ended: input that arrived when the server no longer took any.

The server logs one line for each connection and code (`server/ws/matchServer.ts`), so a line does not say how many messages were denied.

## Earlier attempt

The first attempt broke off before any `act`. Its root cause was not established.

## Limits

- **One run, unequal.** No claim about model strength, balance or how a skilled person would play.
- **No measurements.** Neither decision latency nor performance was measured. The decisions were slow.
- **Not a human's view.** An agent reads far more exact data than a person sees; see [what an agent sees](AGENT_BROWSER_PLAY.md#what-an-agent-sees-that-a-person-does-not).
- **No authorization boundary.** The debugging port is on loopback without authentication; see [trust](AGENT_BROWSER_PLAY.md#trust-there-is-no-authorization-boundary).
- **Manual start.** The run does not show that agents can set up and start a match unattended.
- **Local only.** Nothing here applies to a match between computers or over a real network.
