---
name: subagents-framework-dev
description: >-
  Onboarding and extension guide for the pi-subagents codebase. Use when working on this
  repo's extension code: understanding the file map and data flow, adding a subagent mode or
  a new agent definition source, changing the spawn runner, building a layered extension on
  top of the framework, or dogfooding (using the framework to improve itself). Also covers
  the runnable checks and smoke-test workflow.
---

# pi-subagents framework development

## What this is

A pi extension that delegates tasks to subagents. Each subagent is a **real pi session** —
a spawned `pi` process — with full capability: same tools, skills, extensions, settings,
model, and filesystem access as the main agent. Core is bare by design: a `subagent` tool
(single / parallel / chain) + `/subagent` command. Deeper features are separate extensions.

Read `PLAN.md` first — it records the design decisions (Q&A) and scope boundaries.

## File map (target layout, M1+)

```text
extensions/
  index.ts    entry: registers the subagent tool + /subagent command + rendering
  agents.ts   discovery: .agents/modes/*.md + .pi/agents/*.md + ~/.pi/agent/agents/*.md → AgentConfig
  runner.ts   spawn logic: pi --mode json -p --no-session, JSON event parsing, parallel/chain
tests/
  agents.test.ts  discovery from fixture dirs (precedence, frontmatter)
  runner.test.ts  spawn-args builder + JSON event parsing
```

## Data flow

1. User or main agent invokes the `subagent` tool / `/subagent` command.
2. `agents.ts` discovers agent definitions (modes + pi-native dirs), normalizes to
   `AgentConfig { name, description, model?, systemPrompt, source, filePath }`.
3. `runner.ts` spawns per agent:
   `pi --mode json -p --no-session --approve [--model X] --append-system-prompt <prompt> <task>`
   — `--approve` is required: non-interactive children never show a trust prompt and
   `defaultProjectTrust: "ask"` would silently skip `.agents/skills`/`.pi/settings`/project
   extensions. The parent already decided trust; propagate it. No `--tools` flag (full
   capability by construction; the child reads the same config/skills/settings as the parent).
4. Child emits a JSON event stream on stdout; parse `message_end` for final text + usage.
5. Result text goes back to the main model; usage stats land in tool `details`.

## Adding a subagent mode

Drop a file in `.agents/modes/<id>.md`:

```markdown
---
id: my-agent
title: My Agent
policy: default
---

System prompt for this agent. Keep it behavior-focused: role, what it does, what it never does.
```

No registry edits — discovery scans the directory. `id` (or pi-native `name`) is the handle
used in `{ agent: "my-agent" }`.

## Building a layered extension on top

- Import nothing from the core package at runtime unless it's exported as an API — prefer
  reusing the shared skills and `.agents/modes/` defs, and registering your own tools
  (`/implement`-style workflow presets, interactive wrappers).
- The core stays bare (PLAN.md §8): if your feature needs a core change, propose it first.

## Checks & smoke test

- `npm test` — `node --test tests/`; every non-trivial module (discovery, args builder,
  JSON parsing) has one runnable check.
- Smoke: `pi -e ./extensions/index.ts "use scout to map the extension code"`; `/reload`
  after edits.
- Dogfooding loop (M3): use the extension itself — scout → planner → worker → reviewer — to
  make real changes, then review the diff.

## Pitfalls

- `--mode json` UI methods are no-ops in the child; subagents can't ask the user questions.
- **Always pass `--approve` to the child.** Non-interactive `pi` never prompts for project
  trust; with no saved `trust.json` decision it silently skips project resources — the
  subagent would lose `.agents/skills`, `.pi/settings.json`, and project extensions.
- **Spawn pi via `getPiInvocation()`-style resolution** (spawn `process.execPath` + current
  script when running inside the pi shim, else `pi` on PATH). Bare `spawn("pi", ...)` breaks
  on Windows where `pi` is a `.cmd` shim. Copy the helper from the shipped example
  (`examples/extensions/subagent/index.ts`).
- Keep spawn args explicit; never add `--tools` (silent capability regression).
- Abort: Ctrl+C must kill child processes (spawn with `detached: false`, forward the signal).
- **No recursion guard.** A child inherits extensions from global settings — including this
  one — so a subagent can call the `subagent` tool on itself (unbounded 8×4 fan-out per
  level). Known risk in v0; a depth cap is a layered extension, not core.
- `.agents/modes` files are canonical repo config — don't generate or rewrite them.
