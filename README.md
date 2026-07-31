# pi-subagents

Delegate tasks to full-capability pi subagents.

A subagent is a **real pi session** — a spawned `pi` process — with the same tools, skills,
extensions, settings, model, and filesystem access as the main agent. Nothing restricted,
nothing sandboxed. The core is deliberately bare: a `subagent` tool (single / parallel /
chain) and a `/subagent` command. Deeper features are separate extensions on top.

Status: **planning** (M0 done, implementation in M1 — see PLAN.md).

## Layout

- `extensions/` — the extension (to be implemented)
- `.agents/` — AGENTS-1 standard config: manifest, modes (subagent defs), policies, dev skills
- `tests/` — `node --test` checks
- `PLAN.md` — full plan
- `AGENTS.md` — instructions for AI agents working here
