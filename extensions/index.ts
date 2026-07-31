/**
 * pi-subagents: a `subagent` tool (single / parallel / chain) and a `/subagent` command.
 * Each subagent is a real pi session (runner.ts) with full capability; agent definitions
 * come from .agents/modes, .pi/agents, and ~/.pi/agent/agents (agents.ts).
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { discoverAgents, type AgentConfig } from "./agents.ts";
import {
	MAX_PARALLEL_TASKS,
	getFinalOutput,
	getResultOutput,
	isFailedResult,
	runAgent,
	runChain,
	runParallel,
	truncateOutput,
	type AgentRun,
} from "./runner.ts";

const TaskItem = Type.Object({
	agent: Type.String({ description: "Name of the agent to invoke" }),
	task: Type.String({
		description:
			"Task to delegate; {previous} (chain only) is replaced with the prior step's output",
	}),
});

const SubagentParams = Type.Object({
	agent: Type.Optional(
		Type.String({ description: "Name of the agent to invoke (single mode)" }),
	),
	task: Type.Optional(
		Type.String({ description: "Task to delegate (single mode)" }),
	),
	tasks: Type.Optional(
		Type.Array(TaskItem, { description: "Tasks to run in parallel (max 8)" }),
	),
	chain: Type.Optional(
		Type.Array(TaskItem, { description: "Steps to run sequentially" }),
	),
});

interface SubagentDetails {
	mode: "single" | "parallel" | "chain";
	results: AgentRun[];
}

const formatAgentList = (agents: AgentConfig[], maxItems = 8): string => {
	if (agents.length === 0) return "none";
	const listed = agents.slice(0, maxItems);
	const remaining = agents.length - listed.length;
	return (
		listed.map((a) => `${a.name} (${a.source}): ${a.description}`).join("; ") +
		(remaining > 0 ? `; ... +${remaining} more` : "")
	);
};

function formatTokens(count: number): string {
	if (count < 1000) return count.toString();
	if (count < 10000) return `${(count / 1000).toFixed(1)}k`;
	if (count < 1000000) return `${Math.round(count / 1000)}k`;
	return `${(count / 1000000).toFixed(1)}M`;
}

interface UsageLike {
	turns: number;
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
	cost: number;
	contextTokens?: number;
}

function formatUsageStats(usage: UsageLike, model?: string): string {
	const parts: string[] = [];
	if (usage.turns)
		parts.push(`${usage.turns} turn${usage.turns > 1 ? "s" : ""}`);
	if (usage.input) parts.push(`↑${formatTokens(usage.input)}`);
	if (usage.output) parts.push(`↓${formatTokens(usage.output)}`);
	if (usage.cacheRead) parts.push(`R${formatTokens(usage.cacheRead)}`);
	if (usage.cacheWrite) parts.push(`W${formatTokens(usage.cacheWrite)}`);
	if (usage.cost) parts.push(`$${usage.cost.toFixed(4)}`);
	if (usage.contextTokens && usage.contextTokens > 0)
		parts.push(`ctx:${formatTokens(usage.contextTokens)}`);
	if (model) parts.push(model);
	return parts.join(" ");
}

const totalUsage = (results: AgentRun[]): UsageLike =>
	results.reduce(
		(t, r) => {
			t.input += r.usage.input;
			t.output += r.usage.output;
			t.cacheRead += r.usage.cacheRead;
			t.cacheWrite += r.usage.cacheWrite;
			t.cost += r.usage.cost;
			t.turns += r.usage.turns;
			return t;
		},
		{ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0, turns: 0 },
	);

export default function (pi: ExtensionAPI) {
	pi.registerTool({
		name: "subagent",
		label: "Subagent",
		description: [
			"Delegate tasks to full-capability subagents (real pi sessions with the same tools, skills, settings, and access as the main agent).",
			"Modes: single (agent + task), parallel (tasks array, max 8), chain (sequential; {previous} in a task is replaced with the prior step's output).",
			"Agents come from .agents/modes, .pi/agents, and ~/.pi/agent/agents.",
		].join(" "),
		parameters: SubagentParams,

		async execute(_toolCallId, params, signal, onUpdate, ctx) {
			const agents = discoverAgents(ctx.cwd);
			const makeDetails =
				(mode: SubagentDetails["mode"]) =>
				(results: AgentRun[]): SubagentDetails => ({ mode, results });
			const sendUpdate = (details: SubagentDetails, text: string) =>
				onUpdate?.({ content: [{ type: "text", text }], details });

			const hasChain = (params.chain?.length ?? 0) > 0;
			const hasTasks = (params.tasks?.length ?? 0) > 0;
			const hasSingle = Boolean(params.agent && params.task);
			if (Number(hasChain) + Number(hasTasks) + Number(hasSingle) !== 1) {
				return {
					content: [
						{
							type: "text",
							text: `Provide exactly one mode (single: agent+task, parallel: tasks, chain: chain).\nAvailable agents: ${formatAgentList(agents)}`,
						},
					],
					details: makeDetails("single")([]),
				};
			}

			if (hasChain) {
				const results = await runChain(agents, params.chain!, {
					cwd: ctx.cwd,
					signal,
					onAllUpdate: (all) => {
						const current = all[all.length - 1];
						sendUpdate(
							makeDetails("chain")(all),
							`Chain: step ${all.length} (${current?.agent ?? "?"}) running...`,
						);
					},
				});
				const last = results[results.length - 1];
				if (isFailedResult(last)) {
					return {
						content: [
							{
								type: "text",
								text: truncateOutput(
									`Chain stopped at step ${results.length} (${last.agent}): ${getResultOutput(last)}`,
								),
							},
						],
						details: makeDetails("chain")(results),
						isError: true,
					};
				}
				return {
					content: [
						{
							type: "text",
							text:
								truncateOutput(getFinalOutput(last.messages)) || "(no output)",
						},
					],
					details: makeDetails("chain")(results),
				};
			}

			if (hasTasks) {
				const tasks = params.tasks!;
				if (tasks.length > MAX_PARALLEL_TASKS) {
					return {
						content: [
							{
								type: "text",
								text: `Too many parallel tasks (${tasks.length}). Max is ${MAX_PARALLEL_TASKS}.`,
							},
						],
						details: makeDetails("parallel")([]),
					};
				}
				const results = await runParallel(agents, tasks, {
					cwd: ctx.cwd,
					signal,
					onAllUpdate: (all) => {
						const done = all.filter((r) => r.exitCode !== -1).length;
						sendUpdate(
							makeDetails("parallel")(all),
							`Parallel: ${done}/${all.length} done, ${all.length - done} running...`,
						);
					},
				});
				const successCount = results.filter((r) => !isFailedResult(r)).length;
				const summaries = results.map((r) => {
					const status = isFailedResult(r)
						? `failed${r.stopReason && r.stopReason !== "end" ? ` (${r.stopReason})` : ""}`
						: "completed";
					return `### [${r.agent}] ${status}\n\n${truncateOutput(getResultOutput(r))}`;
				});
				return {
					content: [
						{
							type: "text",
							text: `Parallel: ${successCount}/${results.length} succeeded\n\n${summaries.join("\n\n---\n\n")}`,
						},
					],
					details: makeDetails("parallel")(results),
				};
			}

			const run = await runAgent(agents, params.agent!, params.task!, {
				cwd: ctx.cwd,
				signal,
				onUpdate: (r) =>
					sendUpdate(
						makeDetails("single")([r]),
						truncateOutput(getFinalOutput(r.messages)) || "(running...)",
					),
			});
			if (isFailedResult(run)) {
				return {
					content: [
						{
							type: "text",
							text: truncateOutput(
								`Agent ${run.stopReason || "failed"}: ${getResultOutput(run)}`,
							),
						},
					],
					details: makeDetails("single")([run]),
					isError: true,
				};
			}
			return {
				content: [
					{
						type: "text",
						text: truncateOutput(getFinalOutput(run.messages)) || "(no output)",
					},
				],
				details: makeDetails("single")([run]),
			};
		},

		renderCall(args, theme, _context) {
			const stepList = (
				steps: { agent: string; task: string }[],
				label: string,
			) => {
				let text =
					theme.fg("toolTitle", theme.bold("subagent ")) +
					theme.fg("accent", `${label} (${steps.length})`);
				for (const s of steps.slice(0, 3)) {
					const preview =
						s.task.length > 40 ? `${s.task.slice(0, 40)}...` : s.task;
					text += `\n  ${theme.fg("accent", s.agent)}${theme.fg("dim", ` ${preview}`)}`;
				}
				if (steps.length > 3)
					text += `\n  ${theme.fg("muted", `... +${steps.length - 3} more`)}`;
				return new Text(text, 0, 0);
			};
			if (args.chain?.length) return stepList(args.chain, "chain");
			if (args.tasks?.length) return stepList(args.tasks, "parallel");
			const preview = args.task
				? args.task.length > 60
					? `${args.task.slice(0, 60)}...`
					: args.task
				: "...";
			return new Text(
				theme.fg("toolTitle", theme.bold("subagent ")) +
					theme.fg("accent", args.agent || "...") +
					`\n  ${theme.fg("dim", preview)}`,
				0,
				0,
			);
		},

		renderResult(result, { expanded }, theme, _context) {
			const details = result.details as SubagentDetails | undefined;
			if (!details || details.results.length === 0) {
				const text = result.content[0];
				return new Text(
					text?.type === "text" ? text.text : "(no output)",
					0,
					0,
				);
			}

			if (details.mode === "single") {
				const r = details.results[0];
				const failed = isFailedResult(r);
				const finalOutput = getFinalOutput(r.messages);
				let text = `${failed ? theme.fg("error", "✗") : theme.fg("success", "✓")} ${theme.fg("toolTitle", theme.bold(r.agent))}${theme.fg("muted", ` (${r.source})`)}`;
				if (failed && r.stopReason)
					text += ` ${theme.fg("error", `[${r.stopReason}]`)}`;
				if (failed && (r.errorMessage || r.stderr))
					text += `\n${theme.fg("error", r.errorMessage || r.stderr)}`;
				else if (finalOutput)
					text += `\n${theme.fg("toolOutput", expanded ? finalOutput.trim() : finalOutput.trim().split("\n").slice(0, 5).join("\n"))}`;
				else text += `\n${theme.fg("muted", "(no output)")}`;
				const usageStr = formatUsageStats(r.usage, r.model);
				if (usageStr) text += `\n${theme.fg("dim", usageStr)}`;
				return new Text(text, 0, 0);
			}

			const running = details.results.filter((r) => r.exitCode === -1).length;
			const successCount = details.results.filter(
				(r) => r.exitCode !== -1 && !isFailedResult(r),
			).length;
			const failCount = details.results.length - running - successCount;
			const icon =
				running > 0
					? theme.fg("warning", "⏳")
					: failCount > 0
						? theme.fg("warning", "◐")
						: theme.fg("success", "✓");
			const status =
				running > 0
					? `${details.results.length - running}/${details.results.length} done, ${running} running`
					: `${successCount}/${details.results.length} tasks`;
			let text = `${icon} ${theme.fg("toolTitle", theme.bold(`${details.mode} `))}${theme.fg("accent", status)}`;
			for (const r of details.results) {
				const rIcon =
					r.exitCode === -1
						? theme.fg("warning", "⏳")
						: isFailedResult(r)
							? theme.fg("error", "✗")
							: theme.fg("success", "✓");
				const out =
					getFinalOutput(r.messages) ||
					(isFailedResult(r) ? getResultOutput(r) : "") ||
					(r.exitCode === -1 ? "(running...)" : "(no output)");
				const preview = expanded ? out : out.split("\n").slice(0, 2).join("\n");
				const stepTag =
					details.mode === "chain" && r.step
						? theme.fg("muted", ` (step ${r.step})`)
						: "";
				text += `\n${rIcon} ${theme.fg("accent", r.agent)}${stepTag}${theme.fg("dim", ` ${preview}`)}`;
			}
			const usageStr = formatUsageStats(totalUsage(details.results));
			if (usageStr) text += `\n\n${theme.fg("dim", `Total: ${usageStr}`)}`;
			return new Text(text, 0, 0);
		},
	});

	pi.registerCommand("subagent", {
		description: "Run a subagent directly: /subagent <agent> <task>",
		handler: async (args, ctx) => {
			const match = args.trim().match(/^(\S+)\s+([\s\S]*)$/);
			if (!match) {
				ctx.ui.notify(
					`Usage: /subagent <agent> <task>\nAvailable agents: ${formatAgentList(discoverAgents(ctx.cwd))}`,
					"warning",
				);
				return;
			}
			const agents = discoverAgents(ctx.cwd);
			const run = await runAgent(agents, match[1], match[2], { cwd: ctx.cwd });
			const failed = isFailedResult(run);
			const output = (
				failed
					? getResultOutput(run)
					: getFinalOutput(run.messages) || "(no output)"
			).slice(0, 4000);
			ctx.ui.notify(
				`[subagent ${run.agent}] ${output}`,
				failed ? "error" : "info",
			);
		},
	});
}
