# Host a TurenkiFight online match

This guide covers the current single-room authoritative server. It is intended for a technically comfortable host, but avoids requiring game-source changes. The host starts the match process and shares its URL, room code and assigned player slots. There are no accounts, matchmaking, room discovery, persistence or admission authentication. The room host role can pass to another player; the server itself does not move.

## Quick LAN play (one command)

To hand out: the one-page LAN party guide in [Finnish](LAN_PARTY_GUIDE.fi.md) or [English](LAN_PARTY_GUIDE.en.md).

Without installing anything, use the downloadable Windows package: the `TurenkiFight-LAN-win-x64` artifact of the **LAN package** workflow (`.github/workflows/lan-package.yml`, built by `scripts/packageLan.mjs` with the official Node.js runtime, checksum pinned in the script). Extract it and double-click `host-lan.cmd`. It runs the same LAN host as below without the build step.

Or, on a Windows PC with [Node.js](https://nodejs.org/) 22 or newer and this repository:

- double-click `host-lan.cmd`, or
- run `npm ci` once and then `npm run serve:lan`.

The command builds the client and serves the page and the match server on **one port** (default 8787). It prints the address to open on every computer, for example `http://192.168.1.20:8787/`. That address is all the other players need: no server URL, room code or player slot. A PC with virtual or VPN adapters also lists those addresses; use the first one unless it does not work.

1. On each computer open the address and choose **ONLINE**. One player per computer.
2. The host player chooses **CREATE ROOM**, sets **Players** to the number of computers, picks the other room options and presses **Create room** (gets P1).
3. Once the room exists, others choose **JOIN ROOM** and press **Join room**; each gets the next free slot.
4. Everyone presses **READY**; the room creator presses **HOST START**. **REMATCH** works at the results screen.

The page shows which fighter you are. Every computer uses the same keys: WASD, Space, F, G, H, T.

When the room creator leaves, the room closes and the server immediately opens an empty one; the others get the form back and join again once a new room is created, without reloading. A player whose connection drops mid-match gets the form back and has 30 seconds to press **Join room** and take over the held fighter. Reloading or closing the tab counts as leaving, so do not do that during a match. To require a room code anyway, start with `--room=CODE`. Type `quit` or press Ctrl+C to stop. Options go after `--`, for example `npm run serve:lan -- --port=9000` or `host-lan.cmd --port=9000`; `--help` lists them. `--cert`/`--key` work as with `serve:match`.

The first run usually triggers a Windows Defender Firewall prompt for Node.js: allow it on **private** networks only. Traffic is plain `http://` and `ws://` without authentication, so use this only on a network you trust and do not forward the port on the router.

## Choose a network path

| Use | Web page | Match server | Guidance |
|---|---|---|---|
| Same trusted LAN | Vite/static page over HTTP | `ws://` on the host LAN address | Use only on a trusted private network. Restrict the firewall to the LAN. |
| VPN between players | Page over HTTP or HTTPS | VPN-reachable `ws://` or `wss://` | Preferred for a small remote group; permit only VPN peers. |
| Public internet | Public HTTPS page | Public `wss://` endpoint with a valid certificate | Use a DNS name and a publicly trusted TLS certificate. Do not expose plain `ws://`. Understand that a room code is not authentication. |

With `serve:lan` one process serves both the built client and the authoritative match server. With `serve:match` they are separate processes. GitHub Pages hosts only static assets; it does not run the match server. A server process holds one room at a time.

## LAN/VPN setup with separate processes

1. Install Node.js and check out the repository on the host. From the repository root, run `npm ci`.
2. Start the browser page with `npm run dev -- --host 0.0.0.0` (development) or build it with `npm run build` and serve `dist/` on the LAN/VPN. Share the page address with players.
3. In another terminal, start the authoritative room. Example for a four-player match:

   ```sh
   npm run serve:match -- --host=0.0.0.0 --port=8787 --players=8 --snapshot-hz=20 --start=manual --rematch
   ```

   `--players` is the server capacity; the browser host chooses the actual room size from two up to that capacity. Use `--players=8` to expose every supported room size. Add `--mode=score-brawl|last-man-standing|deathmatch|wave` for the server's legacy default; a browser-created room can choose its own mode, arena and 1/2/3-minute duration. Use `--start=manual` for browser lobby READY/host-start (the default auto mode starts as soon as the configured roster is full). The host presses **HOST START** after all joined participants show READY.
4. Copy the `match-server-ready` JSON line from stdout. It includes the listening URL and generated `roomCode`. Share the reachable server address, room code and one unique slot (P1…P4 in this example) with each player.
5. The host opens `/online.html`, enters the server URL and room code, selects **CREATE ROOM**, chooses mode, arena, player count (not above server capacity), and duration, then connects using an included slot (normally P1). Other players select **JOIN ROOM** and an unclaimed slot. In manual mode everyone chooses **READY**; the first player to join is the room host and can press **HOST START** when all configured slots are ready. The server rejects start attempts from other players.
6. At results, use **Rematch** (requires `--rematch`) or **Leave**. A player who left or dropped can join again on the results screen, or a newcomer can take the free slot. If nobody does, only the room host can start the rematch, without them. `quit` or Ctrl+C stops the server.

For eight players, set `--players=8` and select eight in the browser room form. On a trusted network, use the host's LAN/VPN address, not `127.0.0.1` from another device. Open only the selected TCP port in the host firewall, and scope the rule to the private LAN/VPN where possible.

## Public internet with TLS

This is an operator-run deployment, not a managed service. A DNS name must resolve to the host, the host/network must permit inbound traffic, and the browser page must be served over HTTPS. Obtain and renew a certificate for the DNS name from a trusted certificate authority. Never commit or share the private key.

1. Build and host the static client on HTTPS (for example, use a maintained HTTPS static-file server or a reverse proxy such as Caddy). Publish the `dist/` files; GitHub Pages can provide this static HTTPS page if its public URL is suitable.
2. Make the match server reachable on a TLS endpoint. Direct TLS example:

   ```sh
   npm run serve:match -- --host=0.0.0.0 --port=8787 --players=4 --snapshot-hz=20 --start=manual --rematch --cert=/secure/path/fullchain.pem --key=/secure/path/private-key.pem
   ```

   The certificate must be valid for the hostname players use. Protect the key with restrictive filesystem permissions. The service must be restarted after certificate renewal unless the operator's deployment handles reloads.
3. In each browser, set the server field to `wss://your-match-host.example:8787` (or a WSS reverse-proxy URL) and enter the room code and unique slot. HTTPS pages default the URL scheme to WSS when the server field is left at its default; entering the actual hostname is still required.
4. Keep the firewall limited to the required HTTPS and WSS ports. Monitor server output, apply Node/runtime updates and stop the server after the session.

If a TLS-terminating reverse proxy is used, configure it to pass WebSocket upgrades and proxy to the private match-server listener. In that topology the proxy owns the public certificate; keep the backend port inaccessible from the public internet. Do not use a self-signed or expired certificate for ordinary browser sessions.

## Which pages may connect

The match server refuses a browser page from an unrelated host. It accepts a page served by the same host it is
reached at (any port, so `npm run dev` works), a page on the player's own computer, and this project's published
page (`https://trumppo.github.io`). For a client published anywhere else, name its origin, once per origin:

```sh
npm run serve:match -- --allow-origin=https://game.example
```

The same applies behind a reverse proxy that replaces the `Host` header: keep the original header or list the page's
origin. Bots and other non-browser clients send no origin and are not affected. This is not authentication.

A `?server=` link connects by itself only when the server is on the page's own host; otherwise the page shows the form
filled in and waits for **Join room**.

## Security and operational limits

- `wss` encrypts traffic but does not authenticate players. The room code is an admission secret, not an identity or anti-cheat mechanism; share it only with the intended group.
- Defaults: one room per process, up to eight player slots, a small connection margin for reconnects, 5120-byte messages, 240 messages per 1000 ms, five consecutive invalid-message failures, and a 30-second rejoin window. These are policy limits, not performance measurements.
- A held seat goes only to the browser that had it (a random token in its local storage), also after a reload of the dropped page. Another computer or a cleared browser gets a free slot, or waits until the seat expires. `serve:match` also requires the room code. This is not account-grade identity. When the host disconnects or leaves, the connected player in the lowest seat becomes host. The room ends only when no player is connected or held; `serve:lan` then opens an empty room, while a `serve:match` process must be restarted.
- No capacity guarantee is made for LAN or internet. Gate E's two-machine RTT, jitter, loss and bandwidth values remain `NOT_MEASURED`; loopback and single-machine tests are not network evidence.
- The online client uses authoritative snapshots and draws only the player's own movement ahead of them ([online feel](ONLINE_FEEL.md)). Attacks, hits and the other fighters still depend on the actual link and snapshot interval.

## Troubleshooting

| Symptom | Check |
|---|---|
| Browser cannot connect | Confirm the server ready line's address, correct `ws://` vs `wss://`, port/firewall and that the service is still running. |
| Room code rejected | Use the exact code from the ready line; codes are normalized to uppercase. |
| Slot rejected | Ensure each client uses a different configured player slot and the server `--players` count includes it. |
| HTTPS page reports mixed content | Use a `wss://` server URL with a valid certificate; browsers block insecure WebSocket from secure pages. |
| A player drops after the screen or network froze for a few seconds | Known limitation: the queued input then arrives at once and exceeds the message limit. Join again within 30 seconds; if the host dropped, create a new room. |
| Rejoin fails | Rejoin within 30 seconds from the same browser, with the same room code if one is asked. A former host returns as an ordinary player once the role has passed on. |
| Rematch refused | Start the host with `--rematch`. If a player is missing, let them (or someone else) join on the results screen, or let the host start without them; a free-for-all needs at least two players. |

For verified local checks, see the browser and server tests in the repository. Automated loopback tests validate the code path but do not certify the operator's DNS, firewall, certificate, router or internet path.

## Names and fighters

Each player can type a name (up to 12 characters) and pick one of the eight fighters on the online page, before joining or in the lobby. The browser remembers the choice. Changing it in the lobby means pressing READY again. Names are shown in the lobby, HUD, arena and results next to the slot P1-P8.
