---
name: agents-spec-ref
description: >-
  Quick reference for the .agents (AGENTS-1) repository folder specification and the
  agentskills.io Agent Skills specification. Use when creating, editing, or validating
  .agents/ configs (manifest.yaml, prompts, modes, policies, skills, scopes, profiles,
  state) or SKILL.md files, and when deciding where repo agent configuration belongs. Notes
  where pi's native support differs from the spec (skills: SKILL.md vs SKILL.yaml).
---

# .agents (AGENTS-1) + Agent Skills quick reference

## AGENTS-1 — repo folder layout

`.agents/` at repo root, required structure:

```text
.agents/
  manifest.yaml     REQUIRED: specVersion, defaults (mode/policy/profile), enabled (modes/policies/skills)
  prompts/          REQUIRED: base.md, project.md, snippets/ (MAY be empty)
  modes/            REQUIRED: *.md — named behavior profiles (frontmatter + instruction body)
  policies/         REQUIRED: *.yaml — constraints (filesystem, exec, network, confirmations, limits)
  skills/           REQUIRED (MAY be empty): *.md — Agent Skills (see below)
  scopes/           REQUIRED (MAY be empty): *.yaml — path-based overrides (applyTo globs)
  profiles/         REQUIRED (MAY be empty): *.yaml — named overlays (dev, ci)
  schemas/          REQUIRED (MAY be generated): JSON Schema for the specVersion
  state/            REQUIRED: state.yaml — local selection, MUST be gitignored
```

## Key rules

- `specVersion` is mandatory in manifest.yaml; versioning SHOULD be SemVer.
- IDs: `ALPHA / DIGIT * (ALPHA / DIGIT / "." / "_" / "-")`; case-significant.
- **Deny overrides allow** (paths, hosts, commands) — default conflict behavior.
- Unknown top-level fields MUST fail validation **unless** in an `x` object
  (vendor-namespaced, e.g. `x.pi-subagents.*`).
- Resolution precedence (highest first): tool/CLI overrides → repo .agents → matched scopes
  (most specific wins) → user overlay `~/.agents/` (if enabled).
- `state/state.yaml` selects a mode/profile — it changes nothing canonical, and never commits.
- Spec is a WIP (work in progress); the skills/ subtree has its own spec below.

## Agent Skills (agentskills.io) — what pi actually loads

Pi implements the agentskills.io spec for skills (not the AGENTS-1 SKILL.yaml variant):

- Location: `.agents/skills/*/SKILL.md` (project), `~/.agents/skills/*/SKILL.md` (global),
  `.pi/skills/`, package `skills/` dirs, or `settings.json` `"skills"` entries.
- Frontmatter: `name` (1–64 chars, lowercase/digits/hyphens) + `description`
  (≤1024 chars, should state when to use).
- Body: markdown instructions the model loads on demand.
- Optional: `scripts/`, `references/`, `assets/` subdirectories.
- In `~/.agents/skills/` and project `.agents/skills/`, root `.md` files are **ignored** —
  only `SKILL.md` directories are discovered. In `~/.pi/agent/skills/` and `.pi/skills/`,
  root `.md` files ARE discovered as individual skills.
- Validate: `skills-ref validate .agents/skills/my-skill`.

## Decision helper

- Repo-wide agent instructions → `AGENTS.md` (free-form, separate convention).
- Reusable capability packages → skills (agentskills.io format, since pi reads that).
- Behavior profiles / subagent defs → `.agents/modes/*.md` (AGENTS-1).
- Constraint declarations → `.agents/policies/*.yaml`.

## Sources

- agentskills.io/specification
- github.com/agentsfolder/spec (AGENTS-1)
