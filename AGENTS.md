# TurenkiFight development guide

This repository contains a TypeScript, Phaser 3 and Vite browser fighting game. OpenCode agent definitions are in `.opencode/agents/`.

Before work, read `docs/OPENCODE_HANDOFF.md`, `docs/GAME_DESIGN_DECISIONS.md`, `docs/ARCHITECTURE_PRINCIPLES.md` and `docs/ROADMAP.md`. Read the task-specific specification as well.

Roles: designer defines requirements and acceptance criteria; gameplay implements deterministic mechanics and tests; graphics owns visual assets and presentation; tester independently checks regressions, CI and browser behavior.

Keep simulation headless and deterministic, separate from Phaser rendering. Keep content and balance configurable. Distinguish approved designs from implemented features. Use scoped branches, coordinate ownership of shared files, run relevant tests, document evidence and open pull requests. **Owner policy (2026-11-13): all project agents may open and merge PRs without per-PR owner approval.** Merge only after required CI/checks pass, required independent review is complete, and no known blocker remains; never bypass branch protection or required checks. A merge does not grant product/design approval or mark a milestone accepted. Do not change protected repository settings or commit credentials. Follow [ADR 0001](docs/adr/0001-network-topology.md) for the current authoritative WebSocket implementation. WebRTC remains an alternative; real-network performance is unmeasured.

## Testing on the shared developer PC

The developer PC has 4 cores and several agents test on it at once.

- With a CI worker configured (`TF_WORKER_SSH` is set; see [docs/CI_WORKER.md](docs/CI_WORKER.md)), push the branch and run the browser tests on the worker: a focused spec with `run.sh <branch> "npx playwright test <spec>"`, and the full suite with `run.sh <branch>`. The worker tests only pushed commits and is slower than CI, so read a failure before fixing it.
- On the developer PC, with a worker configured, run only small focused `npx vitest run <file>` runs and `npm run build`. Do not run Playwright there.
- Without a worker, locally run only focused tests: the specs and unit files your change touches (`npx playwright test <spec>`, `npx vitest run <file>`).
- The full browser suite runs in CI, split into four shards with `browser-smoke` as the combined result, or on the CI worker. Do not run the whole of `npm run test:browser` locally; "run it before a PR" elsewhere in these instructions means the CI run on the PR (or the worker run).
- Give each worktree its own `PLAYWRIGHT_PORT`. Outside CI, Playwright reuses whatever already listens on the port, so the default can test another agent's code.
- A browser test must wait for observed state, never for a length of time: a loaded machine draws and ticks far slower than 60 Hz. For a real server match use `tests/browser/serverClock.ts` instead of sitting through the countdown or the match.
- Do not use self-hosted runners.

## OpenCode multi-agent workflow

`opencode.json` makes `designer` the default primary agent. Designer may invoke only `gameplay`, `graphics`, `tester` and `coder` (a Claude-based implementation agent for scoped coding tasks, also selectable as a primary agent); `subagent_depth: 1` prevents worker-to-worker delegation. In this workspace the project configuration allows agents to edit files, run commands, push branches, open PRs and merge them under the policy above. Force-push and `git reset --hard` remain denied; do not weaken those protections or bypass GitHub branch protection.

Designer first reads the current repository and task specification, then creates a small task with ownership and acceptance criteria. Gameplay and Graphics implement independent slices, Tester verifies the resulting changes and returns reproducible findings to Designer. Defects go back to the owning worker and Tester re-checks them. Designer reviews evidence and prepares or coordinates the PR; any authorized agent may merge once required checks and review pass. Product/design decisions and milestone acceptance remain owner-controlled.

Connect the configured provider account in the OpenCode UI with `/connect`, then verify the exact models with `/models` (or `opencode models` where supported) before running a task. Model availability, account entitlements and regional routing are runtime facts; this repository does not contain credentials or override privacy settings. A failed local model lookup must be reported rather than silently replaced with a different provider.

**Owner preference (2026-12-23): route implementation work, including UI and presentation code, to the `coder` agent first.** Independent review stays with `tester`.

**Model tiers (owner request 2026-12-31): all agents use Claude models, and most work should run on the cheap ones.** `designer` uses Fable (planning, architecture, task decomposition), `tester` Sonnet high (review gate), `gameplay` Sonnet medium, `coder` and `graphics` Haiku. Designer hands `coder` small, fully specified tasks. Use `gameplay` instead for simulation, determinism and networking work, or when a `coder` change has failed review twice.

## Work packages and PR batching

Read `.github/AGENT_TASKS.yaml` before claiming work. Prefer a coherent work package of approximately 2–5 related tasks, one feature branch, multiple commits and **one PR when the package is independently reviewable**. Keep existing task IDs and acceptance checks; never bundle unrelated work merely to meet a count. Run focused local tests during development and required CI at PR time. Fix review/CI findings on the same PR. Do not create standalone PRs for routine task-state updates when they can accompany the implementation. Preserve `Task: <primary-task-id>` in PR descriptions until multi-task tracking is supported. PR titles must start `DESIGNER:`, `LOGIC:`, `GRAPHICS:` or `TESTER:`. Agents may merge without per-PR owner approval only after all required checks and reviews pass; never bypass branch protections. Merge is not milestone/product acceptance.
