# PLAN.md — pi-subagents-framework

> This plan encodes the decisions made in the initial design Q&A. Read it before changing scope.
> Milestones M0–M3; status at top.

**Status: M0–M3 done.** M0 repo setup, M1 core v0.1 (smoke-tested), M2 verify & trim (trust propagation + skills dedupe confirmed), M3 packaging & dogfooding (install verified, README rewritten, extension improved itself — see §9).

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
| Runtime architecture | **Spawn `pi` subprocess** per agent: `pi --mode json -p --no-session --approve`. Pi's ExtensionAPI has no nested in-process agent loop; subprocess is the documented, proven path (pi's own `subagent` example). |
| Invocation surface | **`subagent` tool** (single / parallel / chain) + **`/subagent` command**. Workflow prompts (`/implement` presets) = separate extension, not core. |
| Agent definitions | **Follow the standard**: `.agents/modes/*.md` (AGENTS-1 — our extension parses manifest + modes) **plus** pi-native `~/.pi/agent/agents/*.md` and `.pi/agents/*.md` so existing agents keep working. Modes carry `title`, not `description` — the normalized config derives `description` from `title` (or the body's first line) so the tool's agent picker keeps a blurb for every agent. |
| Interactivity | **Headless JSON.** Subagents cannot ask the user questions mid-run (UI is no-op in json mode). No IPC question proxying in v0. |
| Distribution | **Single root npm package** (`pi-subagents-framework`), installable via `pi install` / npm. Future features = separate packages/repos. |
| Trust | **No prompts.** Children are non-interactive: they never show a trust prompt, so the runner passes `--approve` (the parent already decided trust). A bare child with `defaultProjectTrust: "ask"` would silently skip `.agents/skills` and project settings — see §3.4. |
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
own convention provides it. Other AGENTS-1 mode fields (`toolIntent`, `enableSkills`,
`disableSkills`, `includeSnippets`) are **not parsed in v0** — `toolIntent` in the shipped
modes is advisory documentation only (a real AGENTS-1 field, but nothing enforces it here;
enforcement would be `--tools` wiring or a layered extension).

### 3.2 Runner (`extensions/runner.ts`)

Per agent spawn:

```text
pi --mode json -p --no-session --approve [--model <agent.model>] --append-system-prompt <prompt-file> <task>
```

- `--mode json`: structured event stream on stdout → parse `message_end` for final text, usage,
  stop reason (event shape, incl. `msg.usage`/`msg.stopReason`, is already proven by pi's shipped
  subagent example — no design risk here).
- `-p` print mode: no TUI in the child.
- `--no-session`: ephemeral, nothing persisted.
- `--approve`: trust project resources in the child. Non-interactive children never show a trust
  prompt and `defaultProjectTrust: "ask"` would **silently skip** `.agents/skills`, `.pi/settings`,
  and project extensions. The parent already decided trust — propagate it with this flag.
- `--append-system-prompt`: agent's system prompt + task go in as a file or inline text.
- **No `--tools` flag**: full toolset inherited by construction.
- Spawn via the reference example's `getPiInvocation()` pattern (spawn `process.execPath` + current
  script when running from the pi shim, else `pi` on PATH). Bare `spawn("pi", ...)` breaks on
  Windows, where `pi` is a `.cmd` shim.
- cwd inherited → same repo context, same `.agents/skills`, same `.pi/settings`, same extensions
  the main session would load.
- **Known risk (no guard in v0)**: the child inherits extensions from global settings — including
  this one — so a subagent can call the `subagent` tool on itself. No recursion depth limit and no
  cost budget; fan-out is bounded only by `MAX_PARALLEL_TASKS`×`MAX_CONCURRENCY` per level.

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

No confirmation prompts. The child is non-interactive (`-p --mode json`), so it never shows a
trust prompt; without a saved decision or `--approve`, `defaultProjectTrust: "ask"` ignores
project resources entirely. The runner therefore passes `--approve` — the parent already decided
trust, and saved `trust.json` decisions apply to the child anyway via the parent-path lookup.
Verified in M2: a child spawned with `--approve` from an untrusted-location parent (one-shot
`-a`, no saved `trust.json`) loaded both `.agents/skills` and `.pi/settings.json` — see §9.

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
- **M1 — Core v0.1**: adapt the shipped reference implementation
  (`examples/extensions/subagent/` inside the pi package, MIT) as the base — it already
  implements spawn, JSON parsing (usage/stopReason), single/parallel/chain, abort, output caps,
  and rendering. Replace its discovery with `agents.ts` (3-source), add `--approve` and the
  Windows-safe `getPiInvocation`-style spawn, delete the `tools` allowlist path. Runnable checks:
  discovery + spawn-args builder tests. Smoke test: `pi -e ./extensions/index.ts`.
- **M2 — Verify & trim**: confirm child trust propagation (`--approve` → child loads
  `.agents/skills` + `.pi/settings.json`), resolve the skills-dedupe open item, and trim example
  extras out of core scope (workflow prompts, `confirmProjectAgents`). Parallel/chain/usage/abort
  are already shipped by the example — no rebuild needed.
- **M3 — Packaging & dogfooding**: `pi install` from git, README polish, then **use the
  extension to improve itself** (scout → planner → worker on real extension tasks), iterate.

## 7. Test strategy

- One runnable check per non-trivial module, `node --test`, no frameworks:
  - `agents.test.ts` — discovery from fixture dirs (modes + pi dirs, precedence, frontmatter
    parsing).
  - `runner.test.ts` — spawn-args builder (flags incl. `--approve`, prompt file, model,
    `getPiInvocation` resolution).
- Manual smoke: `pi -e ./extensions/index.ts "use scout to map the extension code"`.

## 8. Out of scope (v0 — separate extensions later)

- Workflow prompt presets (`/implement` = scout→planner→worker chains).
- Interactive subagents (question proxying over IPC).
- In-process runner (needs a proper pi API).
- Parent conversation inheritance.
- Recursion depth guard / per-subagent cost budgets (known risk today — see §3.2).

## 9. Verification results (M2 — both items resolved)

- **Skills dedupe: no issue.** Pi dedupes skills by canonicalized file path (`loadSkills` in
  `dist/core/skills.js`: a `realPathSet` silently skips a file already loaded from another
  source). `pi.skills: [".agents/skills"]` (package) and the native project `.agents/skills`
  auto-load resolve to the same files, so the second load is skipped — no double-load, no
  collision warning. Verified empirically: with the repo installed as a local package, the
  four dev skills appear exactly once in a session and stderr is clean. The `pi.skills`
  manifest entry stays — it is what ships the skills to installed consumers (package
  convention dirs only auto-discover `skills/`, not `.agents/skills`).
- **Child trust propagation: confirmed.** Test project created under the system temp dir
  (outside every trusted root) with `.agents/modes/checker.md`, `.agents/skills/repo-skill/`,
  and `.pi/settings.json` (with a `skills` array pointing at an external `probe-skill`).
  Parent ran `pi -p --mode json -a -e <extension>` (one-shot approve, no saved decision);
  the runner's `--approve` child then reported both `repo-skill` (from `.agents/skills`)
  and `probe-skill` (from `.pi/settings.json`) as available, with the inherited cwd. So
  `--approve` correctly makes non-interactive children load project resources.

## 10. Open items

- None. (Recursion guard / cost budgets remain deliberately out of scope — see §8.)

## 11. M3 verification results

- **Packaging**: `npm pack` tarball ships exactly `extensions/` + `.agents/skills/` + README + package.json (stale `.gitkeep` removed). Local install (`pi install <abs path>`) loads the tool in a real session; the installed extension ran the whole dogfood round. Git install (`pi install git:host/user/repo@ref`) uses the same resolution path after the clone step (already proven by the ponytail install); untestable end-to-end without a remote.
- **Dogfooding**: the framework improved itself — scout (read-only) located the untruncated-output gap in single/chain mode vs parallel; planner produced the fix plan; worker (chain step, `{previous}` handoff) wrapped the five content returns in `truncateOutput`; parent reviewed the diff and re-ran `npm test` (10/10). First real chain run; `{previous}` substitution and sequential handoff confirmed.
- **README**: rewritten from stub — install (npm/git/local), tool modes with examples, agent sources/precedence, spawn model, trust rationale, status.
