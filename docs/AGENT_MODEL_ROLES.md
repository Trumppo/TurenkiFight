# Agent and model roles

Task: AGENT-MODEL-ROLES. Status on 2026-12-30: the definitions load in OpenCode 2.6.7 and their permissions were exercised against a local scripted model. **No agent added here has been run on its real model**; provider access is unproven.

**Before the first run of a DeepSeek agent, read [Before a DeepSeek agent runs](#before-a-deepseek-agent-runs).**

## Agents

| Agent | Model | Use it for | Writes |
| --- | --- | --- | --- |
| `designer` (primary, default) | `openai/gpt-6.1-terra#high` | Decisions, task slicing, coordination | yes |
| `coder` | `claude-agent/sonnet#high` | Default implementer, including complex and wide changes and UI code | yes |
| `deepseek-coder` | `opencode/deepseek-v4.1-flash-free` | Small, self-contained code or test slices whose result can be compared | `src/`, `tests/`, `server/` only |
| `gameplay` | `openai/gpt-6-luna` | Simulation and mechanics | yes |
| `graphics` | `openai/gpt-6-luna` | Art and presentation | yes |
| `tester` | `openai/gpt-6-luna` | Independent verification: runs tests, reproduces defects | yes |
| `documentation-auditor` | `opencode/deepseek-v4.1-flash-free` | Checking documents against the repository | no |
| `design-reviewer` | `claude-agent/opus#high` | Second opinion on architecture or design before implementation | no |
| `playtest-analyst` | `openai/gpt-6.1-terra#high` | Player-experience analysis of screenshots, notes and test output | no |

`designer` launches these. Launching `deepseek-coder` or `documentation-auditor` needs the owner's approval each time (`ask`, set in `designer.md` and `opencode.json`). Do not choose **Allow always**: it saves a lasting approval. Subagents cannot launch subagents.

## Choosing

- Implementation goes to `coder` first (owner preference, 2026-12-23). `deepseek-coder` does not replace it.
- Give `deepseek-coder` a slice with named files and acceptance checks: a contained bug fix, added tests, a small refactoring. It cannot search, run or commit: name the files, then review its diff, run the checks and commit yourself or through `coder`. The owner reports that DeepSeek has coded well in their own tests; this project has not measured it.
- `tester` stays the independent check on every implementation, whichever agent wrote it.
- `design-reviewer` is for decisions that are costly to undo. It does not review every pull request and does not repeat tester or coder work.
- Do not use an agent just because it exists or is free.

## Comparing coding agents

Judge `deepseek-coder` against `coder` on what was actually delivered on comparable slices, not on an assumed ranking:

- acceptance checks met on the first try;
- defects found by `tester` and by CI;
- rework needed and changes outside the assigned scope;
- whether the reported results matched reality;
- whether the task was acceptable to send to that provider.

Record the observations in the pull request. There are none yet.

## Before a DeepSeek agent runs

1. **Instruction files leave the machine with every request.** Without a global `~/.config/opencode/AGENTS.md`, OpenCode adds `~/.claude/CLAUDE.md` to the system prompt ([instructions](https://opencode.ai/docs/instructions)). No permission rule affects this. If that file holds anything that must not reach the provider, set `OPENCODE_DISABLE_CLAUDE_CODE_PROMPT=1` for the OpenCode service and restart it (`opencode service set env`, `opencode service restart`), or add a global `AGENTS.md` with what you do want sent. This is the owner's setting; the repository cannot enforce it. The other agents receive the same file from their providers.
2. Put no credential, key or personal data in the task, and approve the launch only for a task you are willing to send.
3. Run `node scripts/verify-agent-permissions.mjs <path-to-opencode-cli>` after changing agent files or upgrading OpenCode.

## Privacy, cost and availability

- Everything an agent is sent or reads goes to its model provider: instructions, the task, and tool results.
- [OpenCode's Console documentation](https://opencode.ai/docs/zen) said on 2026-12-30 that DeepSeek V4.1 Flash 1214 Free is free for a limited time and that its provider has a zero-retention policy and does not train on the data. This is the provider's statement, not something verified here, and it may change: check it before relying on it.
- The model IDs were found in the model catalogue on 2026-12-30. A catalogue entry does not prove that this account may make requests, what they cost or what limits apply.
- There is no automatic fallback. If a model fails, report it.

## Permission limits

These are OpenCode tool rules, not an operating-system sandbox.

| Agent | Can | Cannot |
| --- | --- | --- |
| `deepseek-coder` | read `src/`, `tests/`, `server/`, `docs/` and a few root files; edit the first three; list file names there | shell, git, grep, MCP, Code Mode, web, subagents, paths outside the checkout |
| `documentation-auditor` | read the same plus `README.md`, `opencode.json`, workflows and agent files; list file names | edit, and everything above |
| `design-reviewer`, `playtest-analyst` | read, glob and grep the checkout | edit, shell, MCP, Code Mode, web, subagents |

`read` is also denied for names that look like secrets (`*.env*`, keys, credentials) and, on Windows, for alternate-stream (`:`) and short (`~`) names. `deepseek-coder` cannot write `AGENTS.md` or `CLAUDE.md`, which other agents would load as instructions.

Verified with the script on Windows with OpenCode 2.6.7, using fake canary files: the rules above, including `.env` variants, paths outside the checkout, a harmless shell command and a test MCP server, and the launch approval. A control run shows the same probes succeeding for `coder`. The script is not part of CI and no git command is tried through an agent.

Known gaps:

- **`grep` rules match the search pattern, not the file.** `design-reviewer` and `playtest-analyst` can read a `.env` inside the checkout with `grep` (confirmed by the script). This is why the DeepSeek agents have no `grep`.
- Name patterns cannot recognise a secret stored under an ordinary name in an allowed directory. Keep secrets out of the checkout. Symbolic links and `glob` with a path outside the checkout were not tested.
- Code `deepseek-coder` writes runs with your own rights when you test it. Read the diff first.
- The launch approval covers launching as a subagent. It does not cover a session or automation started directly with such an agent, or a saved **Allow always**.
- A worktree outside the session's checkout is not readable to the four agents.

**Separate, existing risk (not changed here):** `designer`, `gameplay`, `graphics` and `tester` end with an agent rule that allows every shell command. By OpenCode's last-match order this overrides the force-push and `git reset --hard` denials in `opencode.json`. `coder` repeats the denials, but wildcard patterns miss spellings such as `git push origin --force` or `git -C <dir> reset --hard`. A deny rule alone is not hardening: rely on branch protection and on not granting a shell.

`playtest-analyst` cannot open the game. A browser interface for agents has not been tested, nor any sharing of browser tabs between agents. Adding one is a separate change.

## First use

`AGENTS.md` lists these agents. OpenCode reloads agent files when they change in the session's checkout; `/reload` forces it. After merging, confirm that a session offers the four new agents, then make one small real task the first run of each and record whether the request succeeded.
