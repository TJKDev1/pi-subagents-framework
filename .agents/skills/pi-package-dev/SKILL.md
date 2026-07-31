---
name: pi-package-dev
description: >-
  How to structure, package, and distribute a pi package (extensions + skills + prompts +
  themes) via npm or git, and how to test a package locally before sharing. Use when
  preparing a repo for pi install, editing package.json's pi key, wiring convention
  directories, declaring peerDependencies correctly, or debugging why installed resources
  don't load.
---

# pi package development

## What a pi package is

A bundle of extensions, skills, prompt templates, and/or themes installable via:

```text
pi install npm:@scope/pkg@1.0.0
pi install git:github.com/user/repo@v1
pi install /absolute/path/to/package
pi install ./relative/path
```

## Structure

Convention directories (auto-discovered when no `pi` manifest key exists):

- `extensions/` — `.ts`/`.js` extension files
- `skills/` — folders with `SKILL.md` (agentskills.io format)
- `prompts/` — `.md` prompt templates
- `themes/` — `.json` themes

Explicit manifest wins over conventions:

```json
{
  "name": "my-package",
  "type": "module",
  "files": ["extensions", "skills"],
  "pi": {
    "extensions": ["extensions"],
    "skills": [".agents/skills"]
  }
}
```

`pi.*` entries are paths relative to the package root — they may point anywhere in the repo.

## Dependencies

- `@earendil-works/pi-ai`, `@earendil-works/pi-agent-core`, `@earendil-works/pi-coding-agent`,
  `@earendil-works/pi-tui`, `typebox` → **peerDependencies** with `"*"` (pi bundles them).
- Anything else imported at runtime → `dependencies` (pi runs `npm install` on install).

## Local testing

1. In the repo: run the extension directly `pi -e ./extensions/index.ts`.
2. Install locally to see it as consumers would: `pi install ./relative/path` (or the
   absolute path), then verify with `pi list` and `pi --mode json "..."`.
3. For git installs: commit + tag, then `pi install git:github.com/user/repo@v0.1.0`.

## Filtering (per-install)

Settings can narrow what a package loads:

```json
{ "packages": [{ "source": "npm:my-package", "extensions": ["extensions/*.ts"], "skills": [] }] }
```

`!pattern` excludes, `+path`/`-path` force-include/exclude exact paths. Filters narrow the
manifest — they never widen.

## Pitfalls

- `files` in package.json must include everything the `pi.*` entries reference or the tarball
  will be missing resources.
- Runtime deps belong in `dependencies`; production installs skip `devDependencies`.
- Full reference: pi docs `docs/packages.md` under the pi install dir, e.g.
  `C:\Users\thoma\AppData\Roaming\npm\node_modules\@earendil-works\pi-coding-agent\docs\packages.md`.
