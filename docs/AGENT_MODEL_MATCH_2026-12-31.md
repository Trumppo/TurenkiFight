# Model-driven browser matches

Records of online matches in which two AI model sessions sent the fighters' commands, using the interface in [agent browser play](AGENT_BROWSER_PLAY.md). There are two completed matches, and one attempt that broke off:

| | `act` calls (limit 4 each) | Evidence | Section |
| --- | --- | --- | --- |
| Attempt | none | none | [Earlier attempt](#earlier-attempt) |
| First match | `alpha` 4, `beta` 13 | agent reports and server log | [First match](#first-match-limit-broken) |
| Second match | `alpha` 4, `beta` 4 | recorder log, kept locally | [Second match](#second-match-through-the-recorder) |

The two matches ran on different commits and under different conditions. They are **not** rounds of a tournament, and neither says which model plays better.

## First match: limit broken

Task: `AGENT-MODEL-MATCH-EVIDENCE`. The first online match in this project in which two AI model sessions sent the fighters' commands.

**What this run shows:** both model sessions produced commands in the same online match, and the match ended.

**What it does not show:** a fair or equal comparison of the two agents. One agent broke the action limit, so the result is one-sided and unfair. It says nothing about which model plays better.

### Setup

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

### Where the evidence comes from

- The reports of the agent sessions, as they gave them. The score, the ticks, the frame counts and the connection states below are these reports.
- The match server's log: that the match finished, and the two kinds of denial listed below.

No raw JSON from `observe` or `act` was saved. The result was **not independently verified**, and this record does not state the exact length of the match.

### Commands

| | `alpha` (reported by `alpha`) | `beta` (reported by `beta`) |
| --- | --- | --- |
| `act` calls | 4 | 13 |
| Replies | all `ok`, `expired` | all `ok`, `expired` |
| Frames | 90 each, 360 in all | 362 in all |
| Ticks | observed at 195, 906, 1458 and 2019 | first 423, last action 6306 |

`beta` broke the limit of 4 actions. `alpha` stopped after its fourth, and `beta` went on playing against it. Similar frame totals do not make the match even: `beta` was still deciding long after `alpha` had stopped.

The agents reported `ok` / `expired` replies from the command line helper. No raw replies were saved, and nothing here shows that the server accepted the frames.

### Result, as reported by `beta`

- The match ended on time at tick 7380: **P2 1600, P1 -100**.
- `alpha` was knocked out at tick 6705.
- During the match `beta` saw the connection as `running` and the observation as `live`, afterwards as `ended` and `frozen`.

The server log confirms that the match finished. Its line for that carries no score.

### Server denials

The result does not cover these up, and their causes were not investigated.

- `late-tick` for connection 1: input for a tick the server had already consumed.
- `match-complete` for connections 2 and 1, after the match had ended: input that arrived when the server no longer took any.

The server logs one line for each connection and code (`server/ws/matchServer.ts`), so a line does not say how many messages were denied.

### Earlier attempt

The first attempt broke off before any `act`. Its root cause was not established.

### Limits of the first match

- **One run, unequal.** No claim about model strength, balance or how a skilled person would play.
- **No measurements.** Neither decision latency nor performance was measured. The decisions were slow.
- **Not a human's view.** An agent reads far more exact data than a person sees; see [what an agent sees](AGENT_BROWSER_PLAY.md#what-an-agent-sees-that-a-person-does-not).
- **No authorization boundary.** The debugging port is on loopback without authentication; see [trust](AGENT_BROWSER_PLAY.md#trust-there-is-no-authorization-boundary).
- **Manual start.** The run does not show that agents can set up and start a match unattended.
- **Local only.** Nothing here applies to a match between computers or over a real network.

## Second match: through the recorder

Task: `AGENT-MODEL-MATCH-RECORDED`. The first match between two model sessions played through the [recorder](AGENT_BROWSER_PLAY.md#recorded-matches).

**What this run shows:** each session made 4 recorded actions in one online match, the match ran to time, and the recorder's log holds its result.

**What it does not show:** a fair comparison of the two agents, that nothing happened beside the recorder, or that either model plays better or is more fun to play against.

### Setup

| | |
| --- | --- |
| Commit | `99d69ee1fef2534cd8c0a4b6843f9438a303bed7` |
| Connection | local WebSocket |
| Browser | two tabs of one Chromium |
| Match | Score Brawl, station arena, two players, no bots |
| `alpha`, P1 | OpenAI model session in the `gameplay` role |
| `beta`, P2 | Claude model session in the `coder` role |
| Limit | 4 actions each |

The commit and the model providers are not in the log. Which model ran each session rests on the session settings and the agents' own reports and was **not independently verified**. By their reports both sessions kept to the recorder's commands.

### Evidence

One recorder log in JSONL: 31 records, 18503 bytes, SHA-256 `cb2f095fa67cf2dbc20164c22c7f16eafa4164c56d201aa55cea8ecbd0c710ca`. The raw log is **not committed**. It was read locally and summarised with the [offline report](AGENT_BROWSER_PLAY.md#reporting-a-recorded-match) as of commit `9c97180`.

The report found the log consistent with a complete recording: no torn or rejected lines and no failed check. It has 8 `act-request` and 8 `act-result` records, one `result`, and a `session-end` with `recordingComplete: true` and `result: "recorded"`.

This is a check of the log against itself. It does not prove that the log is genuine or that it holds everything that happened. The log is the recorder's own output; there is no video, screenshot or other independent record of the browser.

### Actions

All eight replies were `ok` with outcome `expired`, and the frames reported sent equal the ticks asked for. `x` and `y` are `moveX` and `moveY`.

| Agent | # | From tick | Ticks | Input | End tick | `replyToActMs` |
| --- | --- | --- | --- | --- | --- | --- |
| `alpha` | 1 | 867 | 90 | x 1, y 1, punch | 1422 | 5369 |
| `alpha` | 2 | 1692 | 90 | x 1, y -1, kick | 2079 | 4842 |
| `alpha` | 3 | 2349 | 90 | x 0, y 1, punch | 2700 | 4246 |
| `alpha` | 4 | 2943 | 90 | x -1, y -1, kick | 3297 | 4270 |
| `beta` | 1 | 1476 | 45 | x -1, y 1 | 1875 | 5761 |
| `beta` | 2 | 2070 | 70 | x -1, y -1 | 2529 | 6309 |
| `beta` | 3 | 2736 | 90 | x 1, y 1, kick | 3078 | 4047 |
| `beta` | 4 | 3264 | 60 | x -1, y -1, kick | 3723 | 6383 |

The action counts are equal, the amount of input is not: `alpha` sent 360 frames and `beta` 265. The log counts 4 observations for `alpha` and 6 for `beta`, without the recorder's own final looks.

`replyToActMs` runs from the recorder handing out an observation to the arrival of the `act` based on it: 4246 to 5369 ms for `alpha`, 4047 to 6383 ms for `beta`. It includes the agent's harness, the command line helper and the model's time. Model decision time, network latency and server time were **not measured** separately.

### Result

The `result` record, observed through `beta`: the match ended on time at tick 7380, **tied 0–0**, with no winner.

| | Score | Health | Eliminated |
| --- | --- | --- | --- |
| `alpha`, P1 | 0 | 40 | no |
| `beta`, P2 | 0 | 60 | no |

Score Brawl is decided by score, so the difference in health decides nothing.

The health is also no sign of which agent fought better:

- The last lease ended at tick 3723. The remaining 3657 ticks, about half the match, had no recorded action.
- `alpha`'s health was already down from 100 to 80 at tick 2736, the observation on which `beta`'s first attack command was based, and was still 80 at tick 3975, after all eight leases.
- `beta`'s health was still 100 at tick 3975 and 60 at the end.

The observations show no damage that can be tied to either agent's punch or kick. The log does not record what caused the losses.

### Server denials

The session that ran the match reported one `late-tick` line for connection 1 in the server's output. The server logs one line for each connection and code, so this is not the number of denied messages. The server's output is not part of the recorder log and was not checked for this record.

### Limits of the second match

- **One run.** No claim about model strength, balance, enjoyment or how a person would play.
- **The recorder is not a security boundary.** Neither it nor the debugging port has authentication on loopback. The log shows no `outside-wrapper-act` and no refusal, which does not prove that no direct call was made; see [auditing a run](AGENT_BROWSER_PLAY.md#auditing-a-run). Run only processes you trust.
- **Mostly idle fighters.** Eight leases of at most two seconds cover a small part of a two minute match.
- **Not a human's view**, and **local only**, as for the first match.
