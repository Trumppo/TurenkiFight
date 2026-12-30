# Dependency security

Task: `DEPENDENCY-SECURITY`. State as of 2026-12-31. This is a point-in-time record, not a guarantee: new advisories
appear, so repeat the checks below.

## What was changed

`npm audit` on `main` (e4e4441) reported five vulnerable packages: three critical, one high, one moderate. After the
update it reports none.

| Package | Was | Now | Why |
|---|---|---|---|
| `vite` | 6.4.5 | 6.4.6 | [GHSA-p4f5-76q4-ffq7](https://github.com/advisories/GHSA-p4f5-76q4-ffq7) (critical): code execution on a network-exposed dev server. Patch release in the same major. |
| `ws` | 8.22.1 | 8.23.4 | See below. |
| `vitest`, `@vitest/mocker` | 3.2.7 | 4.1.12 | [GHSA-82fw-gwwq-j7x9](https://github.com/advisories/GHSA-82fw-gwwq-j7x9), [GHSA-qxg6-89mg-rqv8](https://github.com/advisories/GHSA-qxg6-89mg-rqv8), [GHSA-xp26-3454-mjgp](https://github.com/vitest-dev/vitest/security/advisories/GHSA-xp26-3454-mjgp). There is no fixed 3.x. |
| `tinypool` | 1.1.1 | removed | [GHSA-5gmw-xhrv-c9v3](https://github.com/advisories/GHSA-5gmw-xhrv-c9v3), [GHSA-85c8-ppgw-ccpr](https://github.com/advisories/GHSA-85c8-ppgw-ccpr). Vitest 4 no longer uses it. |
| `vite-node` | 3.2.4 (through Vitest) | 3.2.4 (direct) | Not a fix. `serve:match`, `serve:lan`, `bot` and other scripts run on it, and Vitest 4 no longer brings it. Same version as before. |

### `ws` is a runtime dependency

`ws` is listed under `devDependencies`, but the match server, the signaling server, the bots and the Windows LAN
package run it. **`npm audit --omit=dev` reporting zero says nothing about this project's servers.** Read the full
`npm audit`.

The minimum is **8.23.4**, not the 8.23.2 that `npm audit` asked for. On the day of this update the `ws` project had
published two further high severity advisories that the npm audit database did not yet report:
[GHSA-8862-65x6-997w](https://github.com/websockets/ws/security/advisories/GHSA-8862-65x6-997w) and
[GHSA-25qv-j4h4-x525](https://github.com/websockets/ws/security/advisories/GHSA-25qv-j4h4-x525), both fixed in 8.23.4.
The version also covers GHSA-37g9-w4hg-h9qr, GHSA-rx28-c24h-x234 and GHSA-w7p6-25gg-jppr.

**LAN packages built before this update still contain `ws` 8.22.1.** A host who has one should download a new build.

## Network exposure of the Vite dev server

`npm run dev` is `vite --host 0.0.0.0`: every device on the network can reach the dev server. The known code execution
flaw is fixed, but a dev server is not meant to serve untrusted networks and serves project source to whoever connects.

What depends on the binding:

| Use | Needs network access |
|---|---|
| Playing on a LAN (`serve:lan`, the Windows package) | No. It serves the built client and does not run the Vite dev server. |
| Browser tests (`playwright.config.ts`) | No. They pass `--host 127.0.0.1`. |
| [Gate F guide](GATE_F_HOSTING_GUIDE.md), "separate processes" setup | Yes, if the dev server is used instead of serving `dist/`. The guide passes `--host 0.0.0.0` itself. |
| Trying a development build on another device | Yes. |

On a network you do not trust, run `npm run dev -- --host 127.0.0.1`. For a LAN party, use `serve:lan`.

The default was **not** changed. Making it loopback only is a reasonable follow-up, since the documented LAN uses do
not rely on the default, but it changes how developers test from a second device and is an owner decision.

The `vite-node` servers open no extra port: `serve:match`, `serve:lan` and `signaling:dev`, started with
`--host=127.0.0.1`, each listened only on the requested address and port.

## Follow-ups, not done here

- Decide the dev server default (above).
- `vite` 6 and `vite-node` 3 are older majors. `vite-node` 3.2.4 accepts Vite 5 to 7 only, so a move to Vite 8 needs
  a different runner or a newer `vite-node`.
- The LAN package ships its own Node.js runtime (`NODE_VERSION` in `scripts/packageLan.mjs`), which `npm audit` does
  not see. 24.24.0 was the newest 24.x release at the time of this update. Check it with the dependencies.

## Repeating the check

1. `npm ci`, then `npm audit` (without `--omit=dev`).
2. For the network-facing packages, also read the projects' own advisory pages:
   [ws](https://github.com/websockets/ws/security/advisories),
   [Vite](https://github.com/vitejs/vite/security/advisories),
   [Vitest](https://github.com/vitest-dev/vitest/security/advisories).
3. Compare with [Node.js releases](https://nodejs.org/en/about/previous-releases) for the packaged runtime.
4. Choose versions and read the lock file diff. Do not run `npm audit fix --force` unreviewed.
5. When changing the test runner, compare `npx vitest list --json` before and after: the same tests must be collected.
