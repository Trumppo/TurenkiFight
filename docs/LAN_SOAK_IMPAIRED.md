# LAN soak over an impaired local link

An opt-in run of eight production clients against the real LAN host, each through its own
`tests/browser/delayProxy.ts`. It runs on one machine over loopback with an **artificial** delay.
It is not a network measurement: network performance stays **NOT_MEASURED**, and the two-machine
test in [LAN_DIAGNOSTICS.fi.md](LAN_DIAGNOSTICS.fi.md) is not replaced.

## Run

PowerShell:

```powershell
$env:SOAK_IMPAIRED = 'smoke'; npx vitest run tests/lan-soak.test.ts -t impaired; $env:SOAK_IMPAIRED = $null
```

POSIX shell:

```bash
SOAK_IMPAIRED=smoke npx vitest run tests/lan-soak.test.ts -t impaired
```

| `SOAK_IMPAIRED` | Matches |
| --- | --- |
| unset, empty or `0` | none, the run is skipped (`npm test` and CI) |
| `smoke` | 1 |
| `full` | 10 |
| a number up to 999 | that many |
| anything else | the file fails with an error |

Matches are one minute long on the real clock, so allow a little over a minute for each.

## The link

Each direction: 40 ms delay, 0-30 ms seeded jitter, and a 250 ms stall every 1500 ms. Order is
kept, as TCP does. The same seed draws the same delays; when chunks are sent still depends on the
machine, so two runs are not identical.

## What a match does and checks

All eight join, the first creates an eight-player Score Brawl room, and everyone plays with the
local bot policy. After ten seconds one guest's link is cut without a leave message. The seat must
be held, the others must play on, and the guest must get the same seat back. Later matches are
rematches, with the cut moving to the next guest.

The run fails as soon as it sees any of these: a client lost or refused that was not cut, no new
snapshot for a running client for 10 s, a client state that differs from the server's state at the
same tick, anything written to stderr, or an awaited state that never arrives. At the end of a match
every client must have the same result and final state, and after the run no TCP handle may be left.

The summary line counts only what was observed: joins, finished matches, cuts, rejoins and tick
snapshots compared with the server. It is printed only when the whole run passed. Not every
snapshot is compared: only those whose tick the test saw on the server.

## Not covered

Packet loss as such, bandwidth limits, a second machine, Wi-Fi, firewalls, the browser and its
rendering, other modes, and losing the host.

CI runs the two short checks of the same file (the skip guard and a link that drops by surprise)
and the proxy tests in `tests/delay-proxy.test.ts`, not the matches.
