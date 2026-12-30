# Agent and model roles

Task: AGENT-MODEL-ROLES. Status on 2026-12-30: OpenCode 2.6.7 loads the definitions with the models below; **no agent added here has been dispatched**, and no model request has been made with them.

The definitions in `.opencode/agents/` are authoritative for models and permissions. This page says which agent gets which task.

## Agents

| Agent | Model | Use it for | Writes |
| --- | --- | --- | --- |
| `designer` (primary, default) | `openai/gpt-6.1-terra#high` | Decisions, task slicing, coordination | yes |
| `coder` | `claude-agent/sonnet#high` | Default implementer, including complex and wide changes and UI code | yes |
| `deepseek-coder` | `opencode/deepseek-v4.1-flash-free` | Small, self-contained code or test slices whose result can be compared | yes |
| `gameplay` | `openai/gpt-6-luna` | Simulation and mechanics | yes |
| `graphics` | `openai/gpt-6-luna` | Art and presentation | yes |
| `tester` | `openai/gpt-6-luna` | Independent verification: runs tests, reproduces defects | yes |
| `documentation-auditor` | `opencode/deepseek-v4.1-flash-free` | Checking documents against the repository | no |
| `design-reviewer` | `claude-agent/opus#high` | Second opinion on architecture or design before implementation | no |
| `playtest-analyst` | `openai/gpt-6.1-terra#high` | Player-experience analysis of screenshots, notes and test output | no |

Only `designer` is given these subagent launch rights. Subagents cannot launch subagents.

## Choosing

- Implementation goes to `coder` first (owner preference, 2026-12-23). `deepseek-coder` does not replace it.
- Give `deepseek-coder` a slice with named files and acceptance checks: a contained bug fix, added tests, a small refactoring. The owner reports that DeepSeek has coded well in their own tests; this project has not measured it.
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

## Privacy, cost and availability

- Everything an agent reads is sent to its model provider. Do not give any agent credentials or personal data.
- [OpenCode's Console documentation](https://opencode.ai/docs/zen) said on 2026-12-30 that DeepSeek V4.1 Flash 1214 Free is free for a limited time and that its provider has a zero-retention policy and does not train on the data. This is the provider's statement, not something verified here, and it may change: check it before relying on it.
- The model IDs were found in the model catalogue on 2026-12-30. A catalogue entry does not prove that this account may make requests, what they cost or what limits apply.
- There is no automatic fallback. If a model fails, report it.

## Permission limits

- The three read-only agents are denied everything except `read`, `glob` and `grep`, so they have no shell, edits, web, browser, MCP or Code Mode. The caller supplies diffs, CI results and captures.
- They read the checkout the session runs in; a worktree outside it is not readable to them.
- `.env` files are denied to `read`. `grep` permissions match the search pattern rather than the file, so this is not a guarantee for `grep`: keep secrets out of the checkout.
- `deepseek-coder` has the same rights as `coder`: every tool, including connected MCP servers, `.env` files without a prompt, and a shell with the user's own file and network access. The confinement to the checkout in its prompt is an instruction, not an enforced limit.
- The force-push and `git reset --hard` denials are command-pattern matches and do not catch every spelling (for example `git push origin --force`). Separately, `designer`, `gameplay`, `graphics` and `tester` end with an agent rule allowing every shell command, which by OpenCode's last-match order overrides the denials in `opencode.json`. This predates this change and is not fixed here.
- `playtest-analyst` cannot open the game. A browser interface for agents has not been tested; neither has any sharing of browser tabs between agents. Adding one is a separate change.

## First use

The list of agents in `AGENTS.md` ("Designer may invoke only …") does not name the four new agents yet; this page extends it until that file is updated.

OpenCode reloads agent files when they change in the session's checkout; `/reload` forces it. After merging, confirm that the four new agents are listed, then make one small real task the first dispatch of each and record whether the request succeeded.
