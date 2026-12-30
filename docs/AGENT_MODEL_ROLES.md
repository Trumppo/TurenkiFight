# Agent and model roles

Task: AGENT-MODEL-ROLES. Status on 2026-12-31: **conditional and blocked**, not accepted.

- `deepseek-coder` and `documentation-auditor` are **disabled** (`disabled: true`) until the owner has made the [privacy decision](#privacy-decision-that-blocks-the-deepseek-agents).
- `design-reviewer` and `playtest-analyst` are read-only and only for use under the [conditions below](#conditions-of-use).
- The original requirement that none of the new agents can read or edit through a link **is not met**; see [Limits](#limits).
- None of the four has been run on its real model. Provider access is unproven.

The definitions in `.opencode/agents/` are authoritative for models and permissions.

## Agents

| Agent | Model | Use it for | Writes | State |
| --- | --- | --- | --- | --- |
| `designer` (primary, default) | `openai/gpt-6.1-terra#high` | Decisions, task slicing, coordination | yes | in use |
| `coder` | `claude-agent/sonnet#high` | Default implementer, including complex and wide changes and UI code | yes | in use |
| `gameplay` | `openai/gpt-6-luna` | Simulation and mechanics | yes | in use |
| `graphics` | `openai/gpt-6-luna` | Art and presentation | yes | in use |
| `tester` | `openai/gpt-6-luna` | Independent verification: runs tests, reproduces defects | yes | in use |
| `design-reviewer` | `claude-agent/opus#high` | Second opinion on architecture or design before implementation | no | conditional |
| `playtest-analyst` | `openai/gpt-6.1-terra#high` | Player-experience analysis of screenshots, notes and test output | no | conditional |
| `deepseek-coder` | `opencode/deepseek-v4.1-flash-free` | Small, self-contained code or test slices whose result can be compared | `src/`, `tests/`, `server/` | disabled |
| `documentation-auditor` | `opencode/deepseek-v4.1-flash-free` | Checking documents against the repository | no | disabled |

`designer` has the launch rights for the last four, and each launch asks for approval (`ask`, in `designer.md` and `opencode.json`). Subagents cannot launch subagents.

## Choosing

- Implementation goes to `coder` first (owner preference, 2026-12-23). `deepseek-coder` does not replace it.
- Once enabled, give `deepseek-coder` a slice with named files and acceptance checks: a contained bug fix, added tests, a small refactoring. It has no search, shell or git tool: name the files, review its diff, then run the checks and commit yourself or through `coder`. The owner reports that DeepSeek has coded well in their own tests; this project has not measured it.
- `tester` stays the independent check on every implementation, whichever agent wrote it.
- `design-reviewer` is for decisions that are costly to undo. It does not review every pull request and does not repeat tester or coder work.
- Do not use an agent just because it exists or is free.

Judge `deepseek-coder` against `coder` on what was delivered on comparable slices: acceptance checks met first time, defects found by `tester` and CI, rework and out-of-scope changes, whether reported results matched reality, and whether the task was acceptable to send to that provider. There are no observations yet.

## Conditions of use

For all four new agents. These are rules for the person approving; the configuration does not enforce them.

1. **Trusted, clean checkout with no secrets in it.** No `.env` or key files, no links or hard links you did not make, and nothing else changing files while the agent runs.
2. **Attended only.** No overnight or other unattended runs, and no automations or sessions started directly on these agents. Use `coder` for unattended work.
3. **Approve each launch separately.** Never choose **Allow always**, which saves a lasting approval.
4. **Never use `--auto`.** It approves whatever is not explicitly denied; in testing `designer` then launched an agent without the owner. The `ask` rules stop a non-interactive run only without it.
5. **Do not approve a prompt to read or edit a file** from one of these agents. It means the path guard did not load.
6. Run the [permission check](#checking-the-permissions) after changing agent files or the plugin, and after upgrading OpenCode.

## Privacy decision that blocks the DeepSeek agents

Without a global `~/.config/opencode/AGENTS.md`, OpenCode adds `~/.claude/CLAUDE.md` to every agent's system prompt ([instructions](https://opencode.ai/docs/instructions)), so it goes to that agent's model provider. No permission rule affects this.

The owner decides what may reach the DeepSeek provider. The options are to set `OPENCODE_DISABLE_CLAUDE_CODE_PROMPT=1` for the OpenCode service (`opencode service set env`, then `opencode service restart`), to add a global `AGENTS.md` with what should be sent, or to accept the current content. The repository cannot make or check that choice. The other agents already send the same file to their providers.

After the decision, enabling an agent means removing its `disabled: true` line in a reviewed change.

Other facts about that provider:

- Everything an agent is sent or reads goes to its model provider: instructions, the task, and tool results.
- [OpenCode's Console documentation](https://opencode.ai/docs/zen) said on 2026-12-30 that DeepSeek V4.1 Flash 1214 Free is free for a limited time and that its provider has a zero-retention policy and does not train on the data. This is the provider's statement, not verified here.
- The model IDs were found in the model catalogue. That does not prove that this account may make requests, what they cost or what limits apply. There is no automatic fallback.

## Permission rules

| Agent | Tools offered | Paths its rules list |
| --- | --- | --- |
| `deepseek-coder` | read, edit, write | read `src/`, `tests/`, `server/`, `docs/` and a few root files; edit the first three |
| `documentation-auditor` | read | the same plus `README.md`, `opencode.json`, workflows and agent files |
| `design-reviewer`, `playtest-analyst` | read | the checkout, except `.git/` |

None is given shell, grep, glob, MCP, Code Mode, web or subagent tools (`deepseek-coder` is also offered worktree removal, which its rules deny). Direct paths outside the checkout are denied. Names that look like secrets (`*.env*`, keys, credentials) and Windows alternate-stream (`:`) and short (`~`) names are denied by pattern. `deepseek-coder`'s rules deny writing `AGENTS.md` and `CLAUDE.md`.

`grep` and `glob` were removed because `grep` rules match the search pattern, not the file, and returned a denied `.env`; and `glob` does not show its search directory to the permission check.

### Path guard

Permission rules compare path text. In testing, a junction inside the checkout led all four agents outside it, and let `deepseek-coder` write there. `.opencode/plugins/agent-path-guard.js` is a **best-effort** answer to links that already exist: the four agents' `read` and `edit` rules say `ask`, and the plugin grants a request only if, at that moment, no part of the path is a link and the file is not hard-linked. It is not isolation and not a sandbox.

### Plugin risks

- A plugin in `.opencode/plugins/` loads in **every session opened in this repository** and runs with the user's rights. Review changes to it as code.
- It acts only on those four agent names and on `read` and `edit`. A renamed or new restricted agent must be added to its list; until then its reads stay `ask`.
- It depends on the V2 plugin API (`permission.hook("evaluate")`, `event.agent`, `event.resources`), tested on OpenCode 2.6.7 only. A later version could change these without this repository noticing, since the permission check is not part of CI.
- A plugin that failed during setup or had a syntax error was tested: `coder` kept working and `design-reviewer` was refused in a non-interactive run. An interactive session would prompt instead.
- Its `allow` also answers an `ask` that a session-level rule sets for these four agents. An explicit `deny` stays final.

## Limits

- **The check and the file access are separate steps.** A permission hook cannot bind the later open, so a path changed in between gets through. This is why the link requirement is not met and cannot be met this way.
- Hard links are refused by their link count, which depends on the file system reporting it.
- File symbolic links are covered by the unit test on Linux (CI) but were not run through OpenCode, and could not be created on the Windows test machine.
- A secret under an ordinary name in a readable file is readable.
- Instruction files (`AGENTS.md`) are loaded by OpenCode itself, not through these rules; a linked one was not tested.
- Code `deepseek-coder` writes runs with your own rights when you test it. Read the diff first.
- Not tested on macOS, or end to end on Linux.

**Separate, existing risk (not changed here):** `designer`, `gameplay`, `graphics` and `tester` end with an agent rule that allows every shell command. By OpenCode's last-match order this overrides the force-push and `git reset --hard` denials in `opencode.json`. `coder` repeats the denials, but wildcard patterns miss spellings such as `git push origin --force` or `git -C <dir> reset --hard`. Rely on branch protection and on not granting a shell.

`playtest-analyst` cannot open the game. A browser interface for agents has not been tested, nor any sharing of browser tabs between agents.

## Checking the permissions

```sh
npx vitest run tests/agent-path-guard.test.ts
node scripts/verify-agent-permissions.mjs [path-to-opencode-cli]
```

The unit test runs in CI. The script does not: it needs the OpenCode CLI, but no account, and costs nothing. A local scripted model stands in for the provider, with an isolated home and configuration and fake canary data; it enables the disabled agents in its own copies to probe their rules, and separately checks that the committed ones cannot be launched. No git command is tried through an agent.

Without an argument the script uses `OPENCODE_CLI`, then the CLI bundled with the OpenCode (Rune) desktop app on Windows, then `opencode` on `PATH`. To find the bundled CLI by hand:

```powershell
Get-ChildItem "$env:APPDATA\rune-opencode.stable\cli\*\opencode-cli.exe"
```

It was run with `%APPDATA%\rune-opencode.stable\cli\2.6.7-x64-28499b3e75ea\opencode-cli.exe`.

## First use

Whether a session that is already open offers the new agents or loads the plugin has not been checked, and until this is merged and pulled the main checkout does not have the files at all. OpenCode documents that it reloads changed agent files and plugins, and `/reload` forces it. No service was restarted and no user setting changed for this work. The first real run of an enabled agent should be a small task, with its outcome recorded.
