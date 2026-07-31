# AGENTS.md

Instructions for AI coding agents working in this repository.

## What this is

`pi-subagents` — a pi extension framework that lets the main agent delegate tasks to subagents.
Each subagent is a **real pi session** (a spawned `pi` process) with **full capability**: the
same tools, skills, extensions, settings, model, and filesystem access as the main session.
Nothing is restricted or sandboxed.

Core is deliberately **bare but functional**: a `subagent` tool (single / parallel / chain) and
a `/subagent` slash command. Deeper features (workflow prompt presets, interactive subagents)
are meant to live in separate extensions layered on this framework, not in the core.

## Repo layout

```text
extensions/            # The extension (pi package convention dir) — M1 fills this in
tests/                 # node:test runnable checks (npm test)
.agents/               # AGENTS-1 standard repo config (canonical source of truth)
  manifest.yaml        # specVersion, defaults, enabled lists
  prompts/             # base.md + project.md prompt composition
  modes/               # Example subagent definitions (scout, planner, reviewer, worker)
  policies/            # default.yaml — permissive policy (full capability)
  skills/              # Dev skills for working on this repo (pi loads these natively)
  scopes/ profiles/ schemas/ state/
AGENTS.md              # This file
PLAN.md                # Full plan — read before changing scope
```

## Working here

- **Read the skills.** Pi auto-loads `.agents/skills/` — use the `read` tool on the relevant
  `SKILL.md` when a task matches:
  - `pi-extension-dev` — writing/reloading/testing pi extensions (API, events, conventions)
  - `pi-package-dev` — packaging and `pi install` distribution
  - `agents-spec-ref` — the AGENTS-1 and agentskills.io specs (manifest, modes, policies, skills)
  - `subagents-framework-dev` — this codebase: file map, runner, how to add a mode/extension
- **Pi docs** live at
  `C:\Users\thoma\AppData\Roaming\npm\node_modules\@earendil-works\pi-coding-agent\docs\`
  (`extensions.md`, `packages.md`, `skills.md`).
- **No build step.** Extensions are TypeScript loaded via jiti at runtime. No tsc in CI;
  correctness is enforced by reading types and by `node --test`.
- **Scope discipline.** The core stays bare. If a feature feels like it belongs in a separate
  layered extension (workflow prompts, interactivity, in-process runner), say so — don't grow
  the core. See PLAN.md "Out of scope".

## Commands

- `npm test` — run `node --test tests/` (one runnable check per non-trivial module)
- Smoke test the extension: `pi -e ./extensions/index.ts "..."` then `/reload` after edits

## Conventions

- TypeScript, ESM (`type: module`). Imports from `@earendil-works/pi-*` and `typebox` go in
  `peerDependencies` (pi bundles them — do not add to `dependencies`).
- Small focused files: discovery, runner, rendering separate from the entry point.
- Non-trivial logic (branch/loop/parser) leaves ONE runnable check behind: an assert-based
  test in `tests/`. No frameworks, no fixtures.
- No unrequested abstraction, no config for values that never change.

## Git

- Branch from `main`; commits should be small and independently understandable.
- `.agents/state/state.yaml` is gitignored per the AGENTS-1 spec (local state, never committed).
