# Agent browser play

Task: `AGENT-BROWSER-PLAY`. Two AI agents play one real online match, each in its own tab of one Chromium, while a person watches.

**Order of work, as it happened:** the owner asked for a written plan before development. The first slice had already been drafted locally (uncommitted) when that instruction arrived; this plan was written then, before the draft was verified, committed or published.

## Running a match

Start a match server and the development server, each in its own terminal:

```powershell
npm run serve:match -- --players=2 --start=manual --port=8787 --room=AGENT1
npm run dev
```

Start the shared browser (it stays running; a window opens for the person watching):

```powershell
node src/game/agent/cli/agentTab.mjs browser --port 9333
# when done:
node src/game/agent/cli/agentTab.mjs close --agent any --port 9333
```

`browser` starts the Chromium that `npx playwright install chromium` fetched, **directly**, not through an automation library. `--headless` runs it without a window. Some Linux systems (the CI runner is one) also need `--no-sandbox`, which removes a protection, so open only this game in that browser.

**Do not attach Playwright, or another tool that emulates focus, to this browser.** While one is attached every tab claims to be focused and visible: switching tabs ends no lease and all tabs render at once.

### Switching tabs

As in any browser, clicking another tab blurs the one left behind, which **ends its running lease** (`blur`). The agent of that tab can start a new one at once: a tab behind keeps receiving the match and sending input. So a watching person who switches tabs cuts at most one lease, of at most two seconds. Clicking from the browser window to another program does the same to the tab in front.

**The exception is the [autopilot](#autopilot).** A blur ends only a lease. An autopilot that an agent started goes on playing its fighter after the blur, until the match ends, the connection is lost or the agent calls `release`. The owner approved this on 2026-12-31.

**Order matters: the host creates the room before the guest opens a tab.** A page opened with a slot joins at once, and the first to join becomes the host.

```powershell
# Agent alpha
node src/game/agent/cli/agentTab.mjs open --agent alpha --room AGENT1
node src/game/agent/cli/agentTab.mjs create --agent alpha --players 2
# Agent beta
node src/game/agent/cli/agentTab.mjs open --agent beta --room AGENT1 --player P2
node src/game/agent/cli/agentTab.mjs start --agent beta     # READY
# Agent alpha
node src/game/agent/cli/agentTab.mjs start --agent alpha    # READY
node src/game/agent/cli/agentTab.mjs start --agent alpha    # HOST START, once everyone is ready
```

`open` also takes `--page` (default `http://127.0.0.1:5173/online.html`) and `--server` (default `ws://127.0.0.1:8787`). Every command takes `--port`.

The turn of one agent, after the three second countdown:

```powershell
node src/game/agent/cli/agentTab.mjs observe --agent alpha
# read seq, match and tick from the reply, decide, then:
node src/game/agent/cli/agentTab.mjs act --agent alpha --from 1:1:240 --ticks 40 --move-x=1 --kick
```

Write negative directions as `--move-x=-1`. `act` returns when the lease ends. `release` ends it early.

Give each agent its own name and tell it to use only that name. An agent needs only shell access; it does not need the OpenCode browser tools.

A LAN host (`npm run serve:lan`) works as the match server too: humans use its ordinary page, and agent tabs still come from the development server with `--server ws://HOST:8787`.

### From OpenCode browser tools

In OpenCode (Rune) the same interface is reachable through `execute`. Tried from one session, which opened both tabs itself:

```js
const url = 'http://127.0.0.1:5173/online.html?server=ws://127.0.0.1:8787&room=AGENT1';
const host = await tools.rune.browser_open({ url: url + '&agent=alpha' });
await tools.rune.browser_evaluate({ tabID: host.tabID, expression: `(() => {
  const players = document.querySelector('#room-player-count');
  players.value = '2';
  players.dispatchEvent(new Event('change'));
  document.querySelector('#online-connect').click();
})()` });
const guest = await tools.rune.browser_open({ url: url + '&agent=beta&player=P2' });
await tools.rune.browser_evaluate({ tabID: guest.tabID, expression: "__turenkiAgent.pressStart('beta')" });
await tools.rune.browser_evaluate({ tabID: host.tabID, expression: "__turenkiAgent.pressStart('alpha')" });
// Once the lobby shows both ready, press it again for HOST START.
await tools.rune.browser_evaluate({ tabID: host.tabID, expression: "__turenkiAgent.pressStart('alpha')" });
// After the countdown:
await tools.rune.browser_evaluate({ tabID: host.tabID, expression: `(() => {
  const api = __turenkiAgent, seen = api.observe('alpha');
  return api.act('alpha', { seq: seen.seq, match: seen.match, basedOnTick: seen.tick,
    ticks: 60, input: { moveX: 1 } });
})()` });
```

`browser_tabs` lists the tabs of the calling session only. Whether a second session can reach or even share these tabs was **not** tested, so this path does not give two independent agents. Use the shell helper for that.

Observed there: the tabs reported `visibilityState: hidden`, `requestAnimationFrame` did not run, and matches and leases still worked because snapshots drive the input. A screenshot showed the current fight. These were short runs: whether a tab left untouched there stays up to date for long was **not** measured. Keep a page's own timers short or avoid them: an evaluation that waits long can exceed the tool's timeout.

## Recorded matches

Task: `AGENT-MATCH-RECORDER`. An optional recorder for comparing two agents. It is one process that both agents call instead of `agentTab.mjs`: it forwards each call to that helper, holds both to the same number of actions and writes what was observed and sent. It chooses no input and does not replace the model.

**It is not a security boundary.** It has no authentication, and an agent with shell access can still run `agentTab.mjs`, talk to the debugging port, call the recorder with the other agent's name or stop it. The limit holds for requests that go through it; the instructions below are what keeps an agent to it.

### Operator

Set the match up as under [Running a match](#running-a-match) (`open`, `create`, `start` with `agentTab.mjs`), in fresh tabs. Then, in the repository root, in its own terminal:

```powershell
node src/game/agent/cli/matchRecorder.mjs serve --browser-port 9333 --limit 4
```

`--port` is the recorder's own port (default 9334) and listens on `127.0.0.1` only. `--limit` is the number of actions of **each** agent for the whole run of the recorder, rematches included (default 4). When both agents are done and **before** closing the browser:

```powershell
node src/game/agent/cli/matchRecorder.mjs stop
```

`stop` (or Ctrl+C) waits for running calls, looks at both tabs once itself, writes the summary and exits. That last look is where the result comes from if no agent saw the end. Stop after the match has ended, or the result is `missing`.

### Instructions for each agent session

Give each session this, with its own name:

> You are `alpha`. Use only these three commands, only with `--agent alpha`, from the repository root. Do not run `agentTab.mjs`, do not connect to the browser or to the recorder in any other way, and do not stop the recorder. You have 4 actions; `act` and `auto` both count, and refused and failed ones count.
>
> ```
> node src/game/agent/cli/matchRecorder.mjs observe --agent alpha
> node src/game/agent/cli/matchRecorder.mjs act --agent alpha --from SEQ:MATCH:TICK --ticks 40 --move-x=1 --kick
> node src/game/agent/cli/matchRecorder.mjs auto --agent alpha --from SEQ:MATCH:TICK --intent attack --valid-ticks 300
> ```
>
> Take `SEQ:MATCH:TICK` from your latest `observe`. Act while `phase` is `fighting` and `usable` is `true`. `auto` hands your fighter to the built-in bot under the intent you name (`attack`, `evade`, `items`, `throw`, `air` or `balanced`) for `--valid-ticks` game ticks; leave out `--intent` for the default. The bot then plays for you, and the match report counts its frames apart from yours.

Every reply is one line of JSON with `ok`. The command exits with 1 only when no recorder answered: `recorder-unavailable` (nothing listens; nothing was sent) or `no-reply` (the action may have been counted and made).

### Rules

- **Counting.** A well formed `act` or `auto` on an observation this recorder gave the agent takes one action before it is sent. Both share the limit. It is never given back: not for a refusal by the page, a failed or timed out call or a caller that went away. `actsRemaining` is in every reply.
- **Not counted:** requests the recorder itself refuses (`invalid`, `unknown-observation`, `limit-reached`, `busy`, `observe-limit`, `stopping`, `recording-failed`).
- **Token freshness.** `--from` must name an observation the recorder delivered to that agent. The page still applies its own rules: an observation more than 600 ticks (10 s of match time) old is refused as `stale`, and that costs an action. A slow agent observes again just before it acts.
- **Observations.** At most 200 for each agent, one at a time.
- **Fail closed.** Without a recorder the commands fail. After a log write fails, nothing more is observed or sent (`recording-failed`).

### The log

`artifacts-agentplay/match-TIME-PID.jsonl` in the directory the recorder was started in; git ignores it. It is written only while a recorder runs, and nothing is uploaded. File modes restrict it to the owner where the system honours them; on Windows it has the folder's permissions.

One JSON object per line with `v`, `n` (running number), `atMs` (monotonic, from the start of the recorder) and `type`:

| `type` | Holds |
| --- | --- |
| `session-start`, `session-end` | The limit; at the end each agent's counts, `result` (`recorded` or `missing`), `recordingComplete` and `notMeasured`. `session-start` also says `autopilotReport: true`; a log without it is from before the autopilot report |
| `observe`, `observe-failed` | The observation exactly as the agent got it, with `callMs`; `purpose` is `agent` or `final` |
| `act-request` | `kind` (`act` or `auto`; absent in a log from before `auto`), the controls or the intent, `seq`, `match`, `basedOnTick`, the `n` of the observation, `replyToActMs`, `observationsSince` |
| `act-result` | `ok`, `reason`, `outcome`, `framesSent`, the tick at the end of the lease, `callMs` |
| `result` | Match, tick, winner, reason, ranking and each fighter's score, health, KOs |
| `refused` | A request the recorder turned down (the first 100) |
| `undelivered` | The caller was gone when the reply was ready |
| `outside-wrapper-act` | The page had accepted an action this recorder did not send |
| `autopilot` | Written once per agent when the recorder stops: the page's autopilot report, only the listed fields (see [Autopilot](#autopilot)) |
| `autopilot-failed` | The report could not be read, or held a value the recorder does not list |

Only listed fields are copied, and a string only if it is a slot id or a known word (anything else reads `unrecognized`). Player names, looks, messages, addresses, rooms and any reasoning of an agent are neither stored nor passed to the agent. **So an agent playing through the recorder sees less than one using the helper:** no `message`, `name` or `look`. Its observation does show the autopilot's `intent`, `source` and `expiresAtTick`, which are listed fields.

### What the times mean

| Field | Measures | Does not measure |
| --- | --- | --- |
| `replyToActMs` | From the recorder handing out an observation to the arrival of the `act` based on it | The model's decision time alone: it includes the agent's tool harness, shell and Node start-up, and anything the session did in between (`observationsSince`) |
| `callMs` of `observe` | Starting the helper and reading the tab | Network or server latency |
| `callMs` of `act` | The helper call, **including the lease playing out** (up to 2 s) | Latency of any kind |

The model's decision time, the delay from the page to the server and the server's own time are **not measured**; `notMeasured` in the log says so. If an observation is read again at the same tick, the time counts from its first delivery.

### Auditing a run

Read the log, not the agents' reports: `act-request` lines are the actions, `result` is the outcome. Check that there is no `outside-wrapper-act`, and go through the shell commands each session actually ran for direct calls. With the autopilot, read the match report's frame counts before the result: where the bot chose most frames the result says nothing about model skill, and the report says so. The `outside-wrapper-act` check compares the page's sequence number with what the recorder sent. It misses a direct call that the page refused, `release`, lobby presses and anything a script did without using the interface, and it also reports actions made in a tab before the recorder started. A clean log does not prove that nothing else happened.

The log replays what was seen and sent, not the match: which server ticks each input frame reached is not in it.

### Reporting a recorded match

Task: `AGENT-MATCH-REPORT`. An offline summary of **one** log, so that two agents can be discussed on what was recorded. It opens no connection, calls no model and only reads the log.

```powershell
npx vite-node benchmarks/agent/matchReportCli.ts -- --log=artifacts-agentplay/match-TIME-PID.jsonl
```

It writes `match-report-v4-HASH.md` and `.json` into `artifacts-agentplay/report/` of the project (git ignores it). Version 4 adds `auto` and the autopilot section; a log from before them is still read, and its report says so. `HASH` comes from the log's content. The same log gives the same bytes; a different file already under that name is not overwritten, and the command fails.

It holds, for each agent: the slot, actions against the limit, every `act` and `auto` request with its result or `no result recorded`, outcomes and refusals, observations, outside-wrapper actions seen, and median, minimum and maximum of `replyToActMs` and `callMs` (the median of an even count is the mean of the middle two). The frames of the autopilot, by who chose them and, apart, why the neutral ones were neutral. Then the `result` records and the session end, if the log has them. No result, cause or winner is derived from anything else. [What the times mean](#what-the-times-mean) applies, and the report repeats it.

**The log is untrusted input**, as another process wrote it. A line is used only if every value read from it has the expected type, and a string only if it is a slot id or a known word. Other lines are left out and counted; other keys are ignored. Neither their text nor the path of the input appears in a report or an error. A last line without a newline is dropped as torn. A file that does not begin with a session start, or holds two, is refused.

The report says whether the log **looks complete**. It does not when a line is torn, rejected or after the session end (such lines are not used), when records are missing, repeated or out of order, when a `result` differs from the observation before it, or when the session end disagrees with the records: its limit, action, observation and refusal counts, and `recorded` or `missing`. It also follows the records as the recorder writes them:

- Each action names an earlier observation of the same agent that reached it, the first with its `seq`, match and tick, and repeats those three. `observationsSince` and the durations must fit the records.
- Any observation with a tick may be acted on, so refusals such as `stale`, `wrong-match` or `not-fighting` are kept as recorded. An `ok` reply to an observation that was not `running`, or showed the results, is a contradiction, as are more frames than asked for.
- Action numbers count up per agent; `limit-reached` appears only at the limit; `outside-wrapper-act`, `undelivered` and the recorder's final looks must be where its rules put them.

The names of the failed checks and their counts are in the report. This is a check of consistency, not proof that the log is genuine or that nothing happened beside it.

A rematch gives one `result` per match, and `recorded` means that at least one is there. A log whose last match did not end is complete; the report names that match as one with no result. Match numbers are counted by each tab.

The report states the **configured** limit (`--limit`: a whole number from 1 to 10000, default 4) and each agent's `act` requests against it, whether both made the same number and whether both used all. Whether that limit was the intended one is not in the log. The limit belongs to one recorder instance, a direct DevTools (CDP) call on the host passes the recorder, and the report never says that a match was fair.

## Interface

`window.__turenkiAgent`, in a tab opened with `?agent=NAME` (letters, digits, `_`, `-`, at most 32) on the development server. Every call takes that name first.

| Call | Result |
| --- | --- |
| `observe(name)` | A fresh copy of the match as the page shows it, plus `seq`, `match`, `tick` for the next command and `action` for a running lease |
| `act(name, command)` | A promise: `{ ok: true, outcome, framesSent, tick }` when the lease ends, or `{ ok: false, reason }` at once |
| `release(name)` | Ends the running lease |
| `pressStart(name)` | What Start on a gamepad does: READY, HOST START or play again |
| `auto(name, command)` | Starts the [autopilot](#autopilot) or changes its intent: `{ ok: true, intent, source, tick, expiresAtTick }`, or `{ ok: false, reason }` |
| `report(name)` | The [autopilot](#autopilot) report of this tab: `{ ok: true, agent, matches }` for its last 8 matches |

### Can the observation be trusted?

Read `usable` before deciding anything from the match fields. After a connection is lost the page keeps the last fight it received, so `phase` can still read `fighting`.

| `observationStatus` | When | `usable` |
| --- | --- | --- |
| `none` | No snapshot: before joining, in the lobby, after a match start and before its first snapshot, after leaving | `false` |
| `live` | `connection` is `running` and the last snapshot is at most 3 s old | `true` |
| `delayed` | `connection` is `running`, a snapshot is held, and nothing has arrived for over 3 s | `false` |
| `invalid` | `connection` is `running`, a snapshot is held, and its age is missing, not finite or negative, as with a broken clock. How old the data is, is unknown; `act` answers `link-stale` | `false` |
| `frozen` | A snapshot is held and `connection` is no longer `running` (`ended`, `closed`, `error`). It will not be updated on this connection; a rematch or a new join starts over | `false` |

The other fields of an observation that sound alike:

- `stale` (boolean) is the controller's own flag and means only `connection` is `running` and over 3 s have passed since the last snapshot, or since the match start if none has arrived. It is `false` on a closed connection however old the data is, and also when the age is not a number: do not read `false` as fresh.
- `snapshotAgeMs` keeps growing on a closed connection, and before the first snapshot of a match it counts from the match start; `null` when there is nothing to measure from or the age is not a finite, non-negative number.
- `you`, `protected`, `specialReady`, `eliminated` and the `you` of a fighter describe the held data, and are as old as it is.

Limits of `usable`:

- It is not permission to act. `act` also needs `phase` `fighting`; during the countdown an observation is `live` and `act` answers `not-fighting`.
- It speaks of the moment of the call. A decision takes seconds, and the connection may be lost meanwhile.
- It measures when a snapshot last arrived, not whether the match moves: a server that repeats the same tick still reads `live`. Compare `tick` between observations to see that.
- A connection that died silently reads `live` for up to 3 s.
- A page clock that stands still or runs backwards is not detected: the controller reports an age of 0 or one that does not grow, which reads `live`.
- With `ended`, `result` is still the server's final result, although `usable` is `false`.

Why a connection was closed is in `message`. These fields only report it; they do not prevent or recover a disconnect.

Command (`act`): `{ seq, match, basedOnTick, ticks, input, maxAgeTicks? }`. `auto` takes `{ seq, match, basedOnTick, intent?, validTicks?, maxAgeTicks? }` and the same refusals; see [Autopilot](#autopilot).

- `input`: only `moveX`, `moveY` (-1, 0, 1) and `jump`, `punch`, `kick`, `jumpkick` (true/false); omitted means neutral. Punch+kick throws, punch+jump guards, kick+jump is the special.
- `ticks`: 1 to 120 input frames, one per tick (at most two seconds).
- A button already held is released for one frame first, so a repeated `punch` is a new press.
- `maxAgeTicks`: how old the observation may be, default 600 (10 s), at most 1800.
- Refusals: `wrong-agent`, `not-fighting`, `invalid`, `duplicate-seq`, `link-stale`, `wrong-match`, `stale`.
- Outcomes: `expired`, `replaced`, `released`, `blur`, `timeout`, `match-over`, `disconnected`.

After any outcome the next frame is neutral. Frames already sent ahead to the server still apply, and the server may repeat the last input for up to 6 ticks while frames are late.

An agent tab ignores the keyboard and gamepads for fighting; page buttons still work. It does not get the development test hook `__turenkiOnline`, which exposes the controller.

### Trust: there is no authorization boundary

The debugging port listens on loopback **without any authentication**. Any process on the computer, including another user's on a shared machine, can open, read and drive every tab and close the browser. The two agents can therefore observe and control each other's fighter if they choose to: the agent name only prevents mistakes. Run only agents and software you trust, on a computer that is yours, use the shared browser for nothing else, and close it after use.

The same holds inside a tab: whoever can evaluate script there can do anything the page can.

### What an agent sees that a person does not

The comparison is **not** fair to a person playing against an agent.

- Exact positions, heights, health and item coordinates as numbers, and the exact tick.
- The latest received state, up to about one snapshot newer than what is being drawn.
- `action` names a pose at once (`guard`, `knockdown`, `punch`, a special move), and `protected` and `specialReady` are plain flags.
- No reaction to the picture is needed; but a model takes seconds to decide, which outweighs all of the above in a fast fight.
- With the autopilot, the bot decides from more than `observe` shows: see [Autopilot](#autopilot).

Not included, although visible on screen: arena event telegraphs, the Deathmatch safe zone, effects and sounds. An agent can take screenshots for those. Not included because a person cannot see them: cooldown and frame counters, item expiry and velocity, and input of others.

## Autopilot

Task: `AGENT-AUTOPILOT`. An agent can hand its fighter to the **built-in bot** for a while. The bot plays the fighter under an intent the agent names, and the agent need not send a frame for each tick. The autopilot is the bot the game already uses for computer players, under a different seed; it contains no second bot.

**Results with the autopilot say nothing about model skill where the built-in bot chose most frames.** Every match report counts the frames by who chose them, so a run can be read as what it was. The owner approved on 2026-12-31 that the built-in bot may play on behalf of an external browser agent, provided the match log shows it.

| Call | Result |
| --- | --- |
| `auto(name, { seq, match, basedOnTick, intent?, validTicks?, maxAgeTicks? })` | `{ ok: true, intent, source, tick, expiresAtTick }`, or `{ ok: false, reason }` |
| `report(name)` | `{ ok: true, agent, matches }`: per match, the frames by source, the neutral frames by reason, errors and intent changes |

- `intent`: `attack`, `evade`, `items`, `throw`, `air` or `balanced`, which keeps the match's own personality. Left out, the page's default is `balanced` with `source: 'default'`; an intent gives `source: 'model'`.
- `validTicks`: how long the intent holds, 600 ticks (10 s of match time) by default and at most 3600. Then `balanced` applies, marked `default`. `expiresAtTick` is the tick at which that happens. The validity runs from the tick at which the page accepts the request, not from the request: an `auto` sent in the countdown uses part of its validity before the fight starts.
- `auto` shares the sequence number with `act`, so the same rules hold: the observation must be recent, and a later command needs a later `seq`. It is accepted in the countdown, where frames stay neutral until the fight. In the lobby and the results it is refused as `not-fighting`.
- A running lease overrides the autopilot for its ticks; the autopilot resumes after it.
- The autopilot ends with the match, with a lost connection or with `release`, and sends no frames after that. A window blur does **not** end it; see [Switching tabs](#switching-tabs).

### Frames and why they were neutral

Every frame the controller sends is counted once by its source, and a neutral one again by its reason:

| Source | Frame chosen by |
| --- | --- |
| `model-act` | the agent's lease (`act`) |
| `policy-model-intent` | the built-in bot under an intent the agent named |
| `policy-default` | the built-in bot under the default |
| `neutral-failsafe` | no frame of the two above; the reason is one of these |

| Neutral reason | What it is |
| --- | --- |
| `idle` | No lease and no autopilot. **Waiting, not a fail-safe.** |
| `not-fighting` | The autopilot is on, but the match is not in its fight (the countdown, or no match). Waiting, not a fail-safe. |
| `stale-snapshot` | The newest snapshot is over 500 ms old, so the autopilot holds back. |
| `error` | The bot raised an exception, which was caught. |
| `policy-refused` | The bot gave no input for this fighter. |

The page counts `idle` inside `neutral-failsafe`, as it always did. The recorder and the report keep the two apart, so an idle fighter does not read as a failure.

### What the controller sees that `observe` does not show

The bot plays from the match state of the tick it runs on, which is **more** than `observe` shows: the counters that `observe` leaves out (cooldowns, item expiry and velocity, the other fighters' input, as listed under [What an agent sees that a person does not](#what-an-agent-sees-that-a-person-does-not)), and the whole state of every fighter. Its seed is fixed on the page (a base of 1 and the match count), because the page does not know the server's seed, so a run is not reproducible from the server's records alone.

So an autopilot fighter and an agent that decides from `observe` do not play on equal terms, and neither is a person.

### In the recorder

`auto` is an action of the recorder: it takes one of the agent's actions and is counted, refused and logged exactly as `act` is (see [Rules](#rules)). The log gives its `kind` as `auto`, its intent and its validity. When the recorder stops, it reads each tab's report once and writes an `autopilot` record with the listed fields only. Values outside their lists are not copied as they are: an unknown intent or source reads `unrecognized`, and a report that is not of the expected shape is logged as `autopilot-failed`. The page keeps only its last 8 matches of report, so a long run keeps only those.

A log from before the autopilot has no `autopilotReport` mark and no `autopilot` records. The report reads it without the autopilot checks, and says so.

## What is and is not shown

Shown by tests, in one Chromium with nothing attached to it:

- Two separate operating system processes drive two tabs in one real WebSocket match, with both inputs in the server's state, also on the same ticks. Those processes follow fixed scripts.
- After a real tab switch the browser reports that the focus moved and sends a genuine blur; the lease of the tab left behind ends; that tab stays up to date for ten seconds untouched, starts a new lease and the server gets both inputs. The same the other way round.

CI runs this in `--headless=new` on Linux. It was also run with a real window on Windows (`AGENT_HEADED=1`). macOS was not tried.

**Follow-up `AGENT-BROWSER-OBSERVATION`.** The owner tried a match with real agents; the host disconnected, and `observe` showed `connection: 'closed'`, a `snapshotAgeMs` above 52000 and `stale: false`. `observationStatus` and `usable` now say that such data is frozen. The cause of the disconnect was not investigated or fixed.

**Two AI models in one match: shown twice.** In the [first match](AGENT_MODEL_MATCH_2026-12-31.md#first-match-limit-broken) one agent broke the action limit. In the [second](AGENT_MODEL_MATCH_2026-12-31.md#second-match-through-the-recorder) each made 4 of 4 actions through the recorder, and the match ended tied 0–0. Neither is a fair comparison of the two.

The [recorder](#recorded-matches) is tested with scripted callers, against a stand-in for the browser and once against real tabs and the match server. Two model sessions have also played one match through it; the evidence of that run is the recorder's own log.

**Autopilot, shown by unit and scripted tests:** every frame is counted once by its source, the sums of a report add up, idle is reported apart from the fail-safes, a report of an unexpected shape is not logged as it is, and a log from before `auto` is still read. A scripted recorder run and a run of the real controller show these. **Not shown:** that the autopilot plays well, that its intents differ in a real match, or a real two-tab match with `auto` in this change; the browser suite for agent tabs runs in CI.

**Not shown:** a fair comparison of two agents, how long a model's decision takes, or whether the play is meaningful. With leases of at most two seconds and decisions of several seconds, expect fighters that stand still between decisions.

## Plan

### Architecture

```
agent A ─┐ shell/CDP ┌─ tab ?agent=alpha ─ AgentControl ─ OnlineMatchController ─┐
         ├──────────▶│  (one Chromium, loopback only)                            ├─ WebSocket ─ match server
agent B ─┘           └─ tab ?agent=beta  ─ AgentControl ─ OnlineMatchController ─┘
person ─ looks at the same browser
```

- Each tab is an ordinary, separate client with one fighter. The LAN model (one player per browser client) is unchanged, and so are the simulation, server, protocol and controller.
- `AgentControl` supplies the controller's input reader in an agent tab and offers a copied observation. It holds no authority.
- Opt-in: development server only, and only with `?agent=NAME`.

### Slices

| Slice | Content | State |
| --- | --- | --- |
| 1 | Observe, leased input, lobby press, tab separation, shell helper, tests | this pull request |
| 2 | Run two real model-driven agents against each other and record decision latency and behaviour | partly: [two runs, neither a fair comparison](AGENT_MODEL_MATCH_2026-12-31.md); turn times recorded in the second, decision latency not measured |
| 3 | Richer visible information (arena event telegraphs, safe zone), if slice 2 shows a need | not started |
| 4 | Agent access to a match without the development server | needs an owner decision |

No player-agent definitions exist or are assumed to work. Any new agent or subagent must be validated before it is relied on.

### Risks

| Risk | Handling |
| --- | --- |
| Browser tools of an OpenCode session may only reach that session's own tabs | Do not rely on tabs shared between sessions. The shared browser is driven over Chrome DevTools Protocol, which any process on the computer can use |
| Stuck or runaway input | One lease, no queue, at most 120 frames, wall-clock timeout, neutral after release, blur, disconnect and match end |
| An agent decides from old information | Every command carries the match, the observed tick and a sequence number; old, repeated or foreign commands are refused |
| An agent acts in the other's tab | The agent name is checked on every call. This stops mistakes, not malice |
| Two tabs share `localStorage` | Agent tabs keep the rejoin token and name in `sessionStorage`, per tab |
| Hidden tabs are throttled | The shared browser is started with background throttling off; input is also driven by arriving snapshots |
| A tab behind stalls | Measured: with Chromium's background downloads and updates running, the tab behind stopped for 5 to 8 s after a match started. `browser` turns them off; a test fails if the tab falls 3 s behind |
| An automation library hides tab behaviour | Measured: launched by Playwright, no tab was ever blurred or hidden. Chromium is started directly |
| Automating every tab of a running game is slow | Measured while building slice 1: attaching an automation client to all tabs made one call take over 30 s. The shell helper talks to its own tab only |
| An agent sees more than a person | Exact numbers are an advantage; listed below, not claimed to be fair |

### File ownership

`src/online.ts`, `src/game/agent/**`, `tests/agent-control.test.ts`, `tests/agent-recorder.test.ts`, `tests/browser/agent-play.spec.ts`, this document. Nothing else. `onlineMatchController.ts` needed no change.

### Acceptance

1. Two separate processes drive two tabs of one Chromium in one match on the real WebSocket server; the server state shows both inputs, also on the same ticks.
2. A lease ends on time and the fighter stops; blur, server stall, leaving and match end neutralize it.
3. Invalid commands and the other agent's name are refused without effect.
4. Without `?agent` there is no interface; a production build contains none of it.
5. A real tab switch in the shared browser ends the lease of the tab left behind; that tab can still act and stays up to date.

### Independent verification

The `tester` agent, not the author, reviews the pull request: reruns the focused tests on its own port, tries to make input stick or cross tabs, and checks the production bundle. Required CI and that review must pass before a merge.
