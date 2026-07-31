---
name: pi-extension-dev
description: >-
  How to write, hot-reload, and test pi coding agent extensions. Use when creating or
  modifying pi extensions, registering tools/commands, subscribing to pi events, or debugging
  an extension. Covers extension locations, the ExtensionAPI surface, event lifecycle,
  typebox parameter schemas, testing with pi -e, and common pitfalls. Also useful for agents
  auditing or extending extensions written by others.
---

# pi extension development

## What an extension is

A TypeScript module (loaded via jiti, no build step) exporting a default factory:

```typescript
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

export default function (pi: ExtensionAPI) {
  pi.registerTool({
    name: "greet",
    description: "Greet someone by name",
    parameters: Type.Object({ name: Type.String() }),
    async execute(toolCallId, params) {
      return { content: [{ type: "text", text: `Hello, ${params.name}!` }], details: {} };
    },
  });
}
```

## Locations & reload

- `~/.pi/agent/extensions/*.ts` (global), `.pi/extensions/*.ts` (project-local), or a
  directory with `index.ts`.
- Auto-discovered extensions hot-reload with `/reload`.
- Quick test without installing: `pi -e ./path/to/extension.ts`.
- `~/.pi/agent/settings.json` can add more via `"extensions": [...]`.

## ExtensionAPI essentials

- `pi.registerTool({ name, description, parameters (typebox), execute })` — LLM-callable.
- `pi.registerCommand("name", { description, handler })` — slash command.
- `pi.registerShortcut`, `pi.registerFlag`, `pi.registerProvider`.
- `pi.on("event", handler)` — subscribe to lifecycle events (see below).
- `pi.exec(command, args)` — run a shell command from the extension.
- `pi.sendUserMessage(...)`, `pi.setModel(...)`, `pi.getActiveTools()` — control the session.
- UI from the `ctx` in handlers: `ctx.ui.notify/confirm/select/input/setStatus/setWidget`.

## Event lifecycle (relevant subset)

```text
session_start → resources_discover
prompt → input → before_agent_start (inject msg / modify system prompt)
       → agent_start → turn_start → context → tool_execution_start
       → tool_call (can block!) → tool_result (can modify) → turn_end → agent_end → agent_settled
```

Key interceptors: `tool_call` (block/allow), `tool_result` (rewrite), `input`
(transform/handle), `before_agent_start` (inject context or modify system prompt),
`session_before_switch/compact` (cancel).

## Tool execution contract

`execute(toolCallId, params, signal, onUpdate, ctx)` returns
`{ content: [{ type: "text", text }], details }`. Use `signal` for abort handling,
`onUpdate` for streaming progress. `details` is shown in the TUI, `content` goes to the model.

## Testing

- Small helpers: `node --test` on pure logic extracted into modules (no pi imports).
- Extension smoke test: `pi -e ./extensions/index.ts "test prompt"` — then `/reload` after
  every edit.
- `ctx.mode` tells you the run mode (`"tui" | "json" | "rpc" | "print"`) — guard
  terminal-only UI with it; in json mode UI methods are no-ops.

## Pitfalls

- Don't start background resources (timers, watchers, sockets) in the factory — defer to
  `session_start`, clean up in `session_shutdown`.
- Imports of `@earendil-works/pi-*` and `typebox` must be `peerDependencies`, never bundled.
- TypeScript runs via jiti — `import ... from "node:child_process"` works, node built-ins are
  available.
- Full reference: pi docs `docs/extensions.md` (and `docs/skills.md`, `docs/packages.md`) —
  resolve under the pi install dir, e.g. `C:\Users\thoma\AppData\Roaming\npm\node_modules\@earendil-works\pi-coding-agent\docs\`.
