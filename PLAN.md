# PLAN.md — pi-subagents

> This plan encodes the decisions made in the initial design Q&A. Read it before changing scope.
> Milestones M0–M3; status at top.

**Status: M0 done. M1 (core v0.1) is next.**

---

## 1. Vision

A pi extension that lets the main agent delegate tasks to subagents. Each subagent is a **real
pi session** — a spawned `pi` subprocess — with **full capability**: the same tools, skills,
extensions, settings, model, auth, and filesystem access as the main session. No restrictions,
no sandbox, no confirmation prompts. Subagents start with a **fresh context** (repo + task +
their own system prompt), not the parent's chat history.

Core = **bare but functional**: a `subagent` tool + a `/subagent` command. Anything deeper
(workflow prompt presets, interactive subagents, in-process runner) belongs in **separate
extensions** layered on this framework — not in the core.

## 2. Decisions (from Q&A)

| Question | Decision |
| --- | --- |
| "Access to everything" | **Full capability set.** Same tools/skills/extensions/settings/model/fs. Fresh context per agent (repo + task + own prompt). No parent history, no live parent-state access. |
| Runtime architecture | **Spawn `pi` subprocess** per agent: `pi --mode json -p --no-session`. Pi's ExtensionAPI has no nested in-process agent loop; subprocess is the documented, proven path (pi's own `subagent` example). |
| Invocation surface | **`subagent` tool** (single / parallel / chain) + **`/subagent` command**. Workflow prompts (`/implement` presets) = separate extension, not core. |
| Agent definitions | **Follow the standard**: `.agents/modes/*.md` (AGENTS-1 — our extension parses manifest + modes) **plus** pi-native `~/.pi/agent/agents/*.md` and `.pi/agents/*.md` so existing agents keep working. |
| Interactivity | **Headless JSON.** Subagents cannot ask the user questions mid-run (UI is no-op in json mode). No IPC question proxying in v0. |
| Distribution | **Single root npm package** (`pi-subagents`), installable via `pi install` / npm. Future features = separate packages/repos. |
| Trust | **No prompts.** Subagent = normal pi session; the parent's existing project-trust gate already covers `.agents/skills`. |
| Dev skills | Ship all four in `.agents/skills/`: `pi-extension-dev`, `pi-package-dev`, `agents-spec-ref`, `subagents-framework-dev`. |

## 3. Architecture

### 3.1 Agent discovery (`extensions/agents.ts`)

Sources, in precedence order (project overrides user on name conflict):

1. `.agents/modes/*.md` — AGENTS-1 mode files (frontmatter: `id`, `title`, optional `policy`;
   body = system prompt). **No per-agent model override in v0** — parent's model is used
   (true parity); AGENTS-1 requires unknown top-level fields to be `x.*` namespaced, so a
   model override would go in `x.pi-subagents.model` if ever needed.
2. `.pi/agents/*.md` — pi-native project agents (frontmatter: `name`, `description`, `tools?`,
   `model?`).
3. `~/.pi/agent/agents/*.md` — pi-native user agents.

Normalized to `AgentConfig { name, description, model?, systemPrompt, source, filePath }`.
`tools` frontmatter is **ignored** (full capability by design); `model` is honored where pi's
own convention provides it.

### 3.2 Runner (`extensions/runner.ts`)

Per agent spawn:

```text
pi --mode json -p --no-session [--model <agent.model>] --append-system-prompt <prompt-file> <task>
```

- `--mode json`: structured event stream on stdout → parse `message_end` for final text, usage,
  stop reason.
- `-p` print mode: no TUI in the child.
- `--no-session`: ephemeral, nothing persisted.
- `--append-system-prompt`: agent's system prompt + task go in as a file or inline text.
- **No `--tools` flag**: full toolset inherited by construction.
- cwd inherited → same repo context, same `.agents/skills`, same `.pi/settings`, same extensions
  the main session would load.

Capability levels (the example's numbers, keep as defaults):
`MAX_PARALLEL_TASKS = 8`, `MAX_CONCURRENCY = 4`, per-task output cap ~50 KB.

### 3.3 Tool & command (`extensions/index.ts`)

- `subagent` tool, three modes:
  - `single`: `{ agent, task }`
  - `parallel`: `{ tasks: [{ agent, task }...] }`
  - `chain`: `{ chain: [{ agent, task }...] }` with `{previous}` placeholder → sequential
- `/subagent <agent> <task>` command — direct user invocation.
- Results: final message text back to the model, usage stats (turns/tokens/cost) in details.
- Abort: Ctrl+C kills child processes.
- Rendering: minimal v0 — collapsed status line + final result + usage. Full streaming
  tool-call display is polish, not core.

### 3.4 Trust

No confirmation prompts. The subprocess reads the same config as the parent; project trust is
decided by pi's existing flow when the parent session starts.

## 4. Repo layout

```text
pi-subagents-framework/
├── package.json          # pi package: pi.extensions, pi.skills
├── AGENTS.md             # instructions for agents working here
├── PLAN.md               # this file
├── README.md
├── extensions/           # extension sources (M1)
│   ├── index.ts          # entry: subagent tool + /subagent command + render
│   ├── agents.ts         # discovery (modes + pi dirs → AgentConfig)
│   └── runner.ts         # spawn + JSON event parsing + parallel/chain orchestration
├── tests/                # node --test runnable checks
└── .agents/              # AGENTS-1 standard repo config
    ├── manifest.yaml
    ├── prompts/ base.md project.md snippets/
    ├── modes/            # example subagent defs: scout, planner, reviewer, worker
    ├── policies/ default.yaml
    ├── skills/           # the four dev skills (SKILL.md, agentskills.io format)
    └── scopes/ profiles/ schemas/ state/
```

## 5. Skills shipped (`.agents/skills/`)

| Skill | Purpose |
| --- | --- |
| `pi-extension-dev` | How to write/reload/test pi extensions (API, events, pitfalls) |
| `pi-package-dev` | Packaging, pi install, distribution |
| `agents-spec-ref` | AGENTS-1 + agentskills.io quick reference |
| `subagents-framework-dev` | This codebase: file map, runner, adding modes/extensions |

## 6. Milestones

- **M0 — Repo setup** ✅ git init, package.json, AGENTS.md, README, PLAN.md, `.agents/`
  skeleton (manifest, prompts, modes, policies, skills), first commit.
- **M1 — Core v0.1**: `agents.ts` (discovery) + `runner.ts` (single spawn + JSON parsing) +
  `index.ts` (tool + command, minimal render). Runnable check: discovery + spawn-args builder
  tests. Smoke test: `pi -e ./extensions/index.ts`.
- **M2 — Parallel + chain**, usage stats, abort propagation, output caps, expanded view.
- **M3 — Packaging & dogfooding**: `pi install` from git, README polish, then **use the
  extension to improve itself** (scout → planner → worker on real extension tasks), iterate.

## 7. Test strategy

- One runnable check per non-trivial module, `node --test`, no frameworks:
  - `agents.test.ts` — discovery from fixture dirs (modes + pi dirs, precedence, frontmatter
    parsing).
  - `runner.test.ts` — spawn-args builder (flags, prompt file, model).
- Manual smoke: `pi -e ./extensions/index.ts "use scout to map the extension code"`.

## 8. Out of scope (v0 — separate extensions later)

- Workflow prompt presets (`/implement` = scout→planner→worker chains).
- Interactive subagents (question proxying over IPC).
- In-process runner (needs a proper pi API).
- Parent conversation inheritance.

## 9. Open verification items

- Does `pi.skills: [".agents/skills"]` in package.json dedupe against pi's native
  `.agents/skills` auto-load? (Check during M1 dev; adjust manifest if double-loaded.)
- Confirm `--mode json` event shape for usage/stop-reason parsing (test with a real run in M1).
