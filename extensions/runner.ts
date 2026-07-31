/**
 * Subagent runner: spawn a real `pi` session per agent
 * (pi --mode json -p --no-session --approve [--model X] --append-system-prompt <prompt> <task>),
 * parse its JSON event stream, and orchestrate single / parallel / chain runs.
 * Type-only pi imports (erased at runtime) so `node --test` runs without node_modules.
 */

import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { Message } from "@earendil-works/pi-ai";
import type { AgentConfig } from "./agents.ts";

export const MAX_PARALLEL_TASKS = 8;
export const MAX_CONCURRENCY = 4;
export const PER_TASK_OUTPUT_CAP = 50 * 1024;

export interface TaskStep {
	agent: string;
	task: string;
}

export interface UsageStats {
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
	cost: number;
	contextTokens: number;
	turns: number;
}

export interface AgentRun {
	agent: string;
	source: AgentConfig["source"] | "unknown";
	task: string;
	exitCode: number;
	messages: Message[];
	stderr: string;
	usage: UsageStats;
	model?: string;
	stopReason?: string;
	errorMessage?: string;
	step?: number;
}

const emptyUsage = (): UsageStats => ({
	input: 0,
	output: 0,
	cacheRead: 0,
	cacheWrite: 0,
	cost: 0,
	contextTokens: 0,
	turns: 0,
});

/** Resolve how to spawn pi: inside the pi shim run the current script via process.execPath, else `pi` on PATH (Windows .cmd shim). */
export function getPiInvocation(args: string[]): {
	command: string;
	args: string[];
} {
	const currentScript = process.argv[1];
	const isBunVirtualScript = currentScript?.startsWith("/$bunfs/root/");
	if (currentScript && !isBunVirtualScript && fs.existsSync(currentScript)) {
		return { command: process.execPath, args: [currentScript, ...args] };
	}
	const execName = path.basename(process.execPath).toLowerCase();
	if (!/^(node|bun)(\.exe)?$/.test(execName)) {
		return { command: process.execPath, args };
	}
	return { command: "pi", args };
}

/** Full child arg vector: JSON mode, print, ephemeral, trusted, agent prompt, task. */
export function buildSpawnArgs(
	agent: AgentConfig,
	promptFilePath: string | null,
	task: string,
): string[] {
	const args = ["--mode", "json", "-p", "--no-session", "--approve"];
	if (agent.model) args.push("--model", agent.model);
	if (promptFilePath) args.push("--append-system-prompt", promptFilePath);
	args.push(`Task: ${task}`);
	return args;
}

/** Parse one JSON event line; empty/malformed lines are ignored. */
export function parseEventLine(line: string): Record<string, any> | null {
	const trimmed = line.trim();
	if (!trimmed) return null;
	try {
		return JSON.parse(trimmed);
	} catch {
		return null;
	}
}

/** The message fields addMessageUsage reads (subset of pi-ai's Message/Usage). */
interface MessageUsageLike {
	role: string;
	usage?: {
		input?: number;
		output?: number;
		cacheRead?: number;
		cacheWrite?: number;
		cost?: { total?: number };
		totalTokens?: number;
	};
}

/** Accumulate usage from an assistant message (non-assistant messages are ignored). */
export function addMessageUsage(
	usage: UsageStats,
	msg: MessageUsageLike,
): void {
	if (msg.role !== "assistant") return;
	usage.turns++;
	const u = msg.usage;
	if (!u) return;
	usage.input += u.input || 0;
	usage.output += u.output || 0;
	usage.cacheRead += u.cacheRead || 0;
	usage.cacheWrite += u.cacheWrite || 0;
	usage.cost += u.cost?.total || 0;
	usage.contextTokens = u.totalTokens || 0;
}

export function getFinalOutput(messages: Message[]): string {
	for (let i = messages.length - 1; i >= 0; i--) {
		const msg = messages[i];
		if (msg.role === "assistant") {
			for (const part of msg.content) {
				if (part.type === "text") return part.text;
			}
		}
	}
	return "";
}

export function isFailedResult(run: AgentRun): boolean {
	return (
		run.exitCode !== 0 ||
		run.stopReason === "error" ||
		run.stopReason === "aborted"
	);
}

export function getResultOutput(run: AgentRun): string {
	if (isFailedResult(run)) {
		return (
			run.errorMessage ||
			run.stderr ||
			getFinalOutput(run.messages) ||
			"(no output)"
		);
	}
	return getFinalOutput(run.messages) || "(no output)";
}

/** Cap model-visible text at PER_TASK_OUTPUT_CAP (full output stays in tool details). */
export function truncateOutput(output: string): string {
	const byteLength = Buffer.byteLength(output, "utf8");
	if (byteLength <= PER_TASK_OUTPUT_CAP) return output;
	let truncated = output.slice(0, PER_TASK_OUTPUT_CAP);
	while (Buffer.byteLength(truncated, "utf8") > PER_TASK_OUTPUT_CAP) {
		truncated = truncated.slice(0, -1);
	}
	return `${truncated}\n\n[Output truncated: ${byteLength - Buffer.byteLength(truncated, "utf8")} bytes omitted. Full output in tool details.]`;
}

export interface RunOptions {
	cwd?: string;
	signal?: AbortSignal;
	step?: number;
	onUpdate?: (run: AgentRun) => void;
}

/** Spawn one child, stream its JSON events into `run`, resolve on close. Aborts via signal. */
export async function runAgent(
	agents: AgentConfig[],
	agentName: string,
	task: string,
	opts: RunOptions = {},
): Promise<AgentRun> {
	const agent = agents.find((a) => a.name === agentName);
	const run: AgentRun = {
		agent: agentName,
		source: agent?.source ?? "unknown",
		task,
		exitCode: 0,
		messages: [],
		stderr: "",
		usage: emptyUsage(),
		model: agent?.model,
		step: opts.step,
	};

	if (!agent) {
		const available = agents.map((a) => `"${a.name}"`).join(", ") || "none";
		return {
			...run,
			exitCode: 1,
			stderr: `Unknown agent: "${agentName}". Available agents: ${available}.`,
		};
	}

	const emitUpdate = () => opts.onUpdate?.(run);

	let tmpDir: string | null = null;
	let tmpPrompt: string | null = null;
	try {
		if (agent.systemPrompt.trim()) {
			tmpDir = await fs.promises.mkdtemp(
				path.join(os.tmpdir(), "pi-subagent-"),
			);
			tmpPrompt = path.join(tmpDir, "prompt.md");
			await fs.promises.writeFile(tmpPrompt, agent.systemPrompt, {
				encoding: "utf-8",
				mode: 0o600,
			});
		}

		const invocation = getPiInvocation(buildSpawnArgs(agent, tmpPrompt, task));

		const exitCode = await new Promise<number>((resolve) => {
			const proc = spawn(invocation.command, invocation.args, {
				cwd: opts.cwd ?? process.cwd(),
				shell: false,
				stdio: ["ignore", "pipe", "pipe"],
			});
			let buffer = "";

			const processLine = (line: string) => {
				const event = parseEventLine(line);
				if (!event) return;
				if (event.type === "message_end" && event.message) {
					const msg = event.message as Message;
					run.messages.push(msg);
					if (msg.role === "assistant") {
						addMessageUsage(run.usage, msg);
						if (!run.model && msg.model) run.model = msg.model;
						if (msg.stopReason) run.stopReason = msg.stopReason;
						if (msg.errorMessage) run.errorMessage = msg.errorMessage;
					}
					emitUpdate();
				} else if (event.type === "tool_result_end" && event.message) {
					run.messages.push(event.message as Message);
					emitUpdate();
				}
			};

			proc.stdout.on("data", (data) => {
				buffer += data.toString();
				const lines = buffer.split("\n");
				buffer = lines.pop() || "";
				for (const line of lines) processLine(line);
			});
			proc.stderr.on("data", (data) => {
				run.stderr += data.toString();
			});
			proc.on("close", (code) => {
				if (buffer.trim()) processLine(buffer);
				resolve(code ?? 0);
			});
			proc.on("error", () => resolve(1));

			if (opts.signal) {
				const kill = () => {
					proc.kill("SIGTERM");
					setTimeout(() => {
						if (!proc.killed) proc.kill("SIGKILL");
					}, 5000);
				};
				if (opts.signal.aborted) kill();
				else opts.signal.addEventListener("abort", kill, { once: true });
			}
		});

		run.exitCode = exitCode;
		return run;
	} finally {
		if (tmpDir)
			await fs.promises
				.rm(tmpDir, { recursive: true, force: true })
				.catch(() => {
					/* ignore */
				});
	}
}

async function mapWithConcurrencyLimit<TIn, TOut>(
	items: TIn[],
	concurrency: number,
	fn: (item: TIn, index: number) => Promise<TOut>,
): Promise<TOut[]> {
	if (items.length === 0) return [];
	const limit = Math.max(1, Math.min(concurrency, items.length));
	const results: TOut[] = Array.from({ length: items.length });
	let nextIndex = 0;
	const workers: Promise<void>[] = [];
	for (let w = 0; w < limit; w++) {
		workers.push(
			(async () => {
				while (true) {
					const current = nextIndex++;
					if (current >= items.length) return;
					results[current] = await fn(items[current], current);
				}
			})(),
		);
	}
	await Promise.all(workers);
	return results;
}

export interface ChainOptions extends RunOptions {
	onAllUpdate?: (all: AgentRun[]) => void;
}

/** Sequential steps; `{previous}` in a step's task is replaced with the prior step's final output. Stops at the first failure. */
export async function runChain(
	agents: AgentConfig[],
	chain: TaskStep[],
	opts: ChainOptions = {},
): Promise<AgentRun[]> {
	const results: AgentRun[] = [];
	let previous = "";
	for (let i = 0; i < chain.length; i++) {
		const task = chain[i].task.replace(/\{previous\}/g, previous);
		const result = await runAgent(agents, chain[i].agent, task, {
			...opts,
			step: i + 1,
			onUpdate: (run) => opts.onAllUpdate?.([...results, run]),
		});
		results.push(result);
		if (isFailedResult(result)) return results;
		previous = getFinalOutput(result.messages);
	}
	return results;
}

/** Run tasks concurrently (MAX_CONCURRENCY at a time); every task reports independently. */
export async function runParallel(
	agents: AgentConfig[],
	tasks: TaskStep[],
	opts: ChainOptions = {},
): Promise<AgentRun[]> {
	const all: AgentRun[] = tasks.map((t) => ({
		agent: t.agent,
		source: "unknown",
		task: t.task,
		exitCode: -1,
		messages: [],
		stderr: "",
		usage: emptyUsage(),
	}));
	const emit = () => opts.onAllUpdate?.([...all]);
	return mapWithConcurrencyLimit(tasks, MAX_CONCURRENCY, async (t, i) => {
		const result = await runAgent(agents, t.agent, t.task, {
			...opts,
			onUpdate: (run) => {
				all[i] = run;
				emit();
			},
		});
		all[i] = result;
		emit();
		return result;
	});
}
