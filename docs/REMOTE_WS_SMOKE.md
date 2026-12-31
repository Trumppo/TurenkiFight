# Remote WebSocket smoke

Task: REMOTE-WS-SMOKE.

A small, bounded check that the authoritative WebSocket server ([ADR 0001](adr/0001-network-topology.md))
accepts a client, starts a match and answers over loopback or an SSH tunnel, with a manifest that can
be audited afterwards.

**Status:** the tool is verified on one Windows machine over loopback only. The remote procedure below
is a **proposal that has not been run**. No remote host, SSH tunnel or network has been tested, and
this document makes no performance claim.

## What it is

- `benchmarks/remote/wsSmoke.ts` - runner, manifest and validator; importing it does nothing.
- `benchmarks/remote/cli.ts` - command-line entry.
- The socket, inputs, metrics, timeouts and cleanup are the existing [headless bot](../benchmarks/bot/README.md).
  Use the bot for LAN play or longer runs; use this for a short run with a manifest safe to keep.

It is a client. It starts no process on another machine, opens no tunnel, runs no remote command and
does not invoke a shell (it runs `git rev-parse` and `git status` locally, for the commit). The only
server it can start is the throwaway one of `--self-test`, on an ephemeral loopback port.

It connects only to `127.0.0.1` or `::1`. There is no option for another address: a remote server is
reached through an SSH tunnel.

## Local check

```bash
npm ci
npx vite-node benchmarks/remote/cli.ts --self-test
npx vitest run tests/remote-ws-smoke.test.ts
```

To run it as two processes on one machine:

```bash
npm run serve:match -- --host=127.0.0.1 --port=8787 --players=2
# second terminal, with TF_SMOKE_ROOM_CODE set to the roomCode in the server's ready line
npx vite-node benchmarks/remote/cli.ts --route=loopback-direct
```

`--help` lists the options. A run is 600 ticks (10 s) by default and at most 1800, under a timeout of
at most 90 s.

Time bound: the connect waits at most `min(timeout, 10 s)` for the WebSocket to open. The run then has
the timeout to finish. After the run, the client waits at most 1 s for the close handshake and, if the
peer has not answered, destroys the socket. So the process ends within
`timeout + min(timeout, 10 s) + 1 s`: at most 101 s with `--timeout-ms=90000`.

Exit code `0` passed, `1` failed (including a manifest that could not be written; it is then printed
to stdout), `2` invalid arguments (no manifest).

## Proposed remote procedure (not verified)

**Gate:** do none of this before the audit of the remote host's load is finished and a separate
integration plan is approved. Installing, starting a process and connecting over SSH are all covered
by that gate.

Model: the server listens on the remote host's `127.0.0.1` only, and the SSH tunnel is the only way in.
Nothing is opened in a firewall. `<user>` and `<host-alias>` are placeholders; do not commit real
names or addresses.

1. **Remote**, in a checkout of the intended commit with Node.js 22 or newer: record
   `git rev-parse HEAD`, check `git status`, run `npm ci`.
2. **Remote**, in an interactive terminal:

   ```bash
   npm run serve:match -- --host=127.0.0.1 --port=8787 --players=2
   ```

   `--players=2` matters: the smoke claims P1 and P2, and the match starts only when every slot is
   claimed. Note the `roomCode` from the ready line.
3. **Local**, second terminal:

   ```bash
   ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:8787:127.0.0.1:8787 <user>@<host-alias>
   ```

4. **Local**, third terminal (PowerShell; the room code stays out of the command line):

   ```powershell
   $env:TF_SMOKE_ROOM_CODE = Read-Host 'Room code'
   npx vite-node benchmarks/remote/cli.ts --route=ssh-tunnel --server-commit=<sha-from-step-1>
   Remove-Item Env:TF_SMOKE_ROOM_CODE
   ```

5. **Clean up:** type `quit` in the server terminal, stop the tunnel with Ctrl+C, and confirm on the
   remote host that nothing still listens on the port.

A second run needs a new server process (step 2): the smoke client is the room host, and
`serve:match` stays closed after its host leaves.

## Manifest

Written to `benchmarks/out/<runId>.json` (git-ignored), never overwritten, and also printed. A failed
run writes one too. If the file cannot be written, the manifest is still printed to stdout, with a
message on stderr, and the exit code is `1`.

| Field | Meaning |
| --- | --- |
| `network.route` | `in-process-self-test`, `loopback-direct` or `ssh-tunnel`. The last two are the operator's declaration (`routeVerified: false`): the client only sees a loopback address. |
| `network.claim`, `notCovered` | Fixed text stating what the run is not evidence of. |
| `roles` | The smoke client with its slots, and the match server: same process or external. |
| `commits` | Client commit and dirty flag from the local checkout. The server commit is `operator-declared` (the protocol does not report it), `not-supplied`, or `same-checkout` in the self-test. |
| `area` | The part of the game exercised: `ws-authority-smoke`. |
| `metrics` | RTT (application ping to pong), snapshot inter-arrival and input counts seen by this client, or `NOT_MEASURED`. |
| `result`, `checks` | `passed` needs the tick bound, an RTT sample, snapshot samples, no disconnect and at least one input not denied. |

It holds no address, host name, port, room code, command line or error text, and the validator rejects
extra fields. It does hold commit SHAs, a timestamp, the Node.js version, platform and architecture of
the client machine, so read it before sharing.

`lateTicks` does not fail a run. A passed run with many late ticks means the server is reachable, not
that play is good.

| `failureReason` | First thing to check |
| --- | --- |
| `connect-failed` | Is the server running and the tunnel open, on the same port? |
| `join-denied` | Room code unset or wrong, slot already taken, or the match already started. |
| `timeout` | Is the server's `--players` equal to the number of claimed slots, and `--start` left at `auto`? |
| `session-closed`, `transport-closed` | The server's one room was already used (restart it), or the server or tunnel dropped. |
| `check-failed` | See `checks`. |

## Security

- The server speaks plain `ws://`. Keep it bound to `127.0.0.1`; the SSH tunnel provides the
  encryption and the access control. Do not expose the port publicly.
- The room code is admission to a room, not authentication.
- Loopback is shared by every user and process of a host: on a shared machine, others there can reach
  the port.
- The server prints the room code on its stdout; treat saved server logs accordingly.

## Open obstacles to investigate

1. The remote host's load, permissions, Node.js version and free port are unaudited (separate work).
2. `serve:match` has no maximum lifetime and was built for an operator at the terminal. Whether it
   exits when the SSH session drops is unverified; the integration plan should set a time limit and a
   process check.
3. `npm ci` installs the development dependencies too; its disk and load cost on the remote host is
   unmeasured.
4. The client sends input at most 8 ticks (about 133 ms) ahead of the last tick it has seen. On a slow
   link inputs may arrive late; how slow is too slow is unmeasured.
5. RTT through a tunnel includes SSH and a second TCP layer, so it does not predict what a browser
   player on a direct `wss://` or VPN path would see.
6. The server commit cannot be checked from the client.
