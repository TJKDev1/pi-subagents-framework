# Project

`pi-subagents` is a pi extension framework: the main agent delegates tasks to subagents,
each a real pi session with full capability (same tools, skills, settings, model, filesystem).

## Working here

- Read `AGENTS.md` (agent instructions), `PLAN.md` (plan + decisions), and the dev skills in
  `.agents/skills/` (pi loads them; read the matching SKILL.md via the read tool).
- Core stays bare. Deeper features belong in separate layered extensions — propose, don't
  build into the core (see PLAN.md §8).
- The four `.agents/modes/*.md` files are example subagent definitions consumed by the
  extension under development.
