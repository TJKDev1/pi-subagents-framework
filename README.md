# pi-subagents-framework

Delegate tasks to full-capability pi subagents.

A subagent is a **real pi session** — a spawned `pi` process — with the same tools, skills,
extensions, settings, model, and filesystem access as the main agent. Nothing restricted,
nothing sandboxed. Subagents start with a **fresh context** (repo + task + their own system
prompt), not your chat history.

The core is deliberately bare: a `subagent` tool (single / parallel / chain) and a
`/subagent` command. Workflow presets, interactive subagents, and cost guards are separate
extensions on top — not core.

## Install

```text
pi install npm:pi-subagents-framework    # npm
pi install git:github.com/TJKDev1/pi-subagents-framework@v0.1.0 # git (tag or commit)
pi install /path/to/pi-subagents-framework # local checkout
```

## Usage

The `subagent` tool has three modes:

| Mode | Shape | Behavior |
| --- | --- | --- |
| `single` | `{ agent, task }` | One agent, one task |
| `parallel` | `{ tasks: [{agent, task}...] }` | Concurrent, max 8 tasks |
| `chain` | `{ chain: [{agent, task}...] }` | Sequential; `{previous}` in a task is replaced with the prior step's output; stops on first failure |

```text
single:  scout the repo for dead code
parallel: [review extensions/index.ts, review extensions/runner.ts] with reviewer
chain:   planner: plan the fix → worker: implement {previous} and test it
```

Or directly from the prompt: `/subagent scout map the test layout`.

Results come back as the final message text, with per-run usage (turns/tokens/cost) in tool
details. Ctrl+C aborts running children.

## Agents

Subagent definitions come from three sources, in precedence order (project overrides user):

1. `.agents/modes/*.md` — AGENTS-1 mode files (`id` + `title` frontmatter, body = system prompt)
2. `.pi/agents/*.md` — pi-native project agents (`name`/`description`/`model`)
3. `~/.pi/agent/agents/*.md` — pi-native user agents

`tools` frontmatter is ignored — every subagent has the **full** toolset by design. `model`
is honored where pi's own convention provides it; otherwise the child uses the parent's
model. This repo ships four example modes under `.agents/modes/`: `scout`, `planner`,
`reviewer`, `worker`.

## How it works

Each subagent runs as:

```text
pi --mode json -p --no-session --approve [--model <agent.model>] --append-system-prompt <prompt> <task>
```

`--mode json -p` = headless, no TUI. `--no-session` = ephemeral. `--approve` = trust project
resources in the child — the parent already decided trust, so a non-interactive child never
pauses on a trust prompt (a bare child with `defaultProjectTrust: "ask"` would silently skip
`.agents/skills` and `.pi/settings.json`). The child inherits the parent's cwd, so it sees the
same repo context — but the child is non-interactive: it cannot ask the user questions mid-run.

## Layout

- `extensions/` — the extension: `index.ts` (tool + command), `agents.ts` (discovery), `runner.ts` (spawn + orchestration)
- `.agents/` — AGENTS-1 config: manifest, modes, policies, the four dev skills
- `tests/` — `node --test` runnable checks (`npm test`)

## Status

Core v0.1 shipped and verified: trust propagation, skills dedupe, and end-to-end
scout → planner → worker dogfood runs confirmed. See `PLAN.md` for the full plan and
out-of-scope list (recursion guards, cost budgets, interactivity — all future layered
extensions).

## License

MIT
