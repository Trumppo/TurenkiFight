# Persistent Tailscale test rig

Task: REMOTE-TEST-RIG. Owner approved on 2026-12-31: a standing multiplayer server on the remote test
host, reachable only over the owner's Tailscale tailnet.

It is the [LAN host](LAN_PARTY_GUIDE.en.md) (`server/lan`, page and match server on one port) run as a
systemd service. Simulation and protocol are unchanged.

## What is on the server

| Item | Value |
| --- | --- |
| User | `turenkifight`, system user, no home directory, no login shell |
| Releases | `/opt/turenkifight/releases/<sha>` (running and previous), `/opt/turenkifight/current` link |
| Room code | `/etc/turenkifight/room.env`, readable by root only |
| Unit | `/etc/systemd/system/turenkifight.service`, enabled at boot |
| Listener | `127.0.0.1:8787` only |
| Forward | `tailscale serve --bg --tcp 8787` to that listener; no Funnel, no firewall change |

Limits: `MemoryMax=350M`, `MemorySwapMax=64M`, `CPUQuota=100%` (one of two CPUs), `Nice=10`,
`OOMScoreAdjust=500`, `TasksMax=64`, restart after 5 s with at most 5 starts in 300 s, journal rate limit
200 lines per 30 s. The unit may only talk to loopback (`IPAddressDeny=any`) and cannot write to the
file system.

The server needs Node.js 22 or newer and Tailscale already installed. No packages are installed.

## Play

1. The player's device must be in the same tailnet (or have the server shared to it in Tailscale).
2. Open `http://<server-tailnet-ip>:8787/` (or `http://<server-tailnet-name>:8787/`) in a browser.
3. **ONLINE**. The first player takes **CREATE ROOM**, the others **JOIN ROOM**. Each types the room code.
4. Everyone presses READY; the creator presses HOST START. A room takes 2 to 8 players; the creator
   chooses the size and may add bots.

There is one room. When its creator leaves or loses the connection, the room closes and a new one can be
created straight away, with the same code. The page is plain `http`; Tailscale encrypts the traffic.

## Operate

Run from a checkout on a machine that can `ssh` to the server as root. The values below are placeholders.

```powershell
$env:TF_RIG_TARGET = '<user>@<host>'
$env:TF_RIG_SSH = 'ssh -i <key-file> -o BatchMode=yes'   # optional; "wsl -e ssh ..." works too
node scripts/testRig/rig.mjs deploy <commit>   # install or update; default HEAD
node scripts/testRig/rig.mjs status            # release, service, listener, forward, recent log
node scripts/testRig/rig.mjs code              # print the room code
node scripts/testRig/rig.mjs new-code          # change it (restarts the server, ending any match)
node scripts/testRig/rig.mjs uninstall         # remove everything in the table above
```

`TF_RIG_SSH` is split on spaces, so its paths cannot contain any.

`deploy` takes the files of the commit with `git archive`, then runs `npm ci` and the build **on the
operator's machine** and sends the built page and a single bundled server file over SSH. Nothing is built
on the shared host. A deploy restarts the server and ends any match in progress. If the new release does
not answer, the previous one is started again. It refuses to proceed if port 8787 is already used by
something else, and it only ever adds or removes its own `tailscale serve` port.

The server's address: `tailscale ip -4` on the server, or the Tailscale admin console. Do not commit it.

The room code also appears in the server's journal (`journalctl -u turenkifight`), which root and the
system's log readers can see. `status` hides it.

## Smoke test

[The smoke tool](REMOTE_WS_SMOKE.md) reaches a tailnet address only with `--route=tailnet` and an IPv4
`--host` in `100.64.0.0/10`. It needs a server that starts by itself when its slots are filled; the rig
waits for HOST START, so run a temporary second instance on the server and remove it afterwards:

First check that port 8788 is free: `ss -ltnH 'sport = :8788'` prints nothing and
`tailscale serve status` does not list it. If it is taken, use another port in all the commands.

```bash
systemd-run --collect --unit=turenkifight-smoke -p User=turenkifight -p MemoryMax=350M -p CPUQuota=100% \
  -p Nice=10 -p OOMScoreAdjust=500 -p RuntimeMaxSec=600 -p StandardOutput=null \
  -p EnvironmentFile=/etc/turenkifight/room.env -p WorkingDirectory=/opt/turenkifight/current \
  /usr/bin/node server/lan/serveLan.mjs --host=127.0.0.1 --port=8788 --players=2 --start=auto
tailscale serve --bg --tcp 8788 tcp://127.0.0.1:8788
# ... run the smoke from a tailnet device, then:
tailscale serve --tcp=8788 off
systemctl stop turenkifight-smoke
```

```powershell
$env:TF_SMOKE_ROOM_CODE = Read-Host 'Room code'
npx vite-node benchmarks/remote/cli.ts --route=tailnet --host=<server-tailnet-ip> --port=8788 --server-commit=<sha>
Remove-Item Env:TF_SMOKE_ROOM_CODE
```

## First results (2026-12-31)

One Windows client, one network path (ping about 20 ms), server Node.js 24.23.0, commit `b862bfd`,
3 runs of 600 ticks against one server process.

| Run | Result | RTT p50 | RTT p95 | Late inputs |
| --- | --- | --- | --- | --- |
| 1 | passed | 21.9 ms | 30.1 ms | 0 |
| 2 | passed | 24.1 ms | 37.6 ms | 0 |
| 3 | passed | 24.7 ms | 39.7 ms | 0 |

The [SSH tunnel runs](REMOTE_WS_SMOKE.md#first-run-2026-12-31) on the same day had RTT p50 50-56 ms and
p95 73-84 ms, so most of that was the tunnel. Snapshot interval p50 was 50 ms in both.

Also checked on the same day:

- The page and its assets load over the tailnet.
- Two headless Chromium pages on one computer created and joined a room with the code and played, twice in
  a row: after the creator's page closed, a new room was created without any work on the server.
- After `kill -9` the service came back by itself and answered over the tailnet.
- Memory peak of the temporary smoke instance: 31 MiB.

## Peer limits

- A connection that holds no seat 5 s after connecting is closed. At most 8 may wait without a seat; a newer
  one closes the oldest of them.
- A peer with more than 1 MiB of unsent data is dropped.
- A browser page from another host is refused unless its origin is allowed (`--allow-origin`).
- After 5 wrong room codes within 60 s, every join waits its turn (one a second, at most 4 waiting)
  before the code is checked. Behind the forward all players share one address, so nobody is blocked by
  source. While the queue is full, every join is refused, a correct room code included: the browser says the
  server is busy checking room codes and to try again in a moment. Retry once the queue has drained.
- At most 60 connection log lines per 10 s; the rest are counted.

These apply to `serve:match` and `serve:lan` too; the pacing only where a room code is set.

## Limits and untested

- One room per server, and the room code is the same for every room until `new-code`. The code is
  admission, not authentication; anyone in the tailnet can load the page.
- A creator who stays connected keeps the room; only `new-code` or a restart takes it away.
- Not tested: two or more people on separate devices, 8 players, a full-length match over the tailnet,
  how the game feels, a relayed (DERP) path, mobile browsers, a server reboot, and long-running load on
  the shared host.
- Uninstall leaves old journal entries until journald rotates them.
