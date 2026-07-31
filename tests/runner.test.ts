import assert from "node:assert/strict";
import { test } from "node:test";
import type { AgentConfig } from "../extensions/agents.ts";
import {
	addMessageUsage,
	buildSpawnArgs,
	getPiInvocation,
	parseEventLine,
	truncateOutput,
	type UsageStats,
} from "../extensions/runner.ts";

const agent: AgentConfig = {
	name: "scout",
	description: "Scout",
	systemPrompt: "You are scout.",
	source: "modes",
	filePath: "/fixture/scout.md",
};

test("buildSpawnArgs: json, print, no-session, approve, prompt file, task", () => {
	const args = buildSpawnArgs(agent, "/tmp/prompt.md", "map the code");
	assert.deepEqual(args, [
		"--mode",
		"json",
		"-p",
		"--no-session",
		"--approve",
		"--append-system-prompt",
		"/tmp/prompt.md",
		"Task: map the code",
	]);
});

test("buildSpawnArgs: model flag when set, no prompt flag when system prompt empty", () => {
	const withModel: AgentConfig = { ...agent, model: "claude-haiku-4-5" };
	assert.deepEqual(buildSpawnArgs(withModel, null, "t"), [
		"--mode",
		"json",
		"-p",
		"--no-session",
		"--approve",
		"--model",
		"claude-haiku-4-5",
		"Task: t",
	]);
});

test("getPiInvocation: spawns the current script under node (argv[1] exists in tests)", () => {
	const inv = getPiInvocation(["--mode", "json"]);
	assert.equal(inv.command, process.execPath);
	assert.equal(inv.args[0], process.argv[1]);
	assert.deepEqual(inv.args.slice(1), ["--mode", "json"]);
});

test("parseEventLine: ignores empty and malformed lines", () => {
	assert.equal(parseEventLine(""), null);
	assert.equal(parseEventLine("not json"), null);
	assert.deepEqual(parseEventLine('{"type":"message_end"}'), {
		type: "message_end",
	});
});

test("addMessageUsage: accumulates usage from assistant messages only", () => {
	const usage: UsageStats = {
		input: 0,
		output: 0,
		cacheRead: 0,
		cacheWrite: 0,
		cost: 0,
		contextTokens: 0,
		turns: 0,
	};

	addMessageUsage(usage, { role: "user" });
	assert.equal(usage.turns, 0);

	addMessageUsage(usage, {
		role: "assistant",
		usage: {
			input: 100,
			output: 50,
			cacheRead: 20,
			cacheWrite: 10,
			cost: { total: 0.001 },
			totalTokens: 150,
		},
	});
	assert.deepEqual(usage, {
		input: 100,
		output: 50,
		cacheRead: 20,
		cacheWrite: 10,
		cost: 0.001,
		contextTokens: 150,
		turns: 1,
	});
});

test("truncateOutput: caps multi-byte safe output at the cap", () => {
	const big = "x".repeat(60 * 1024);
	const truncated = truncateOutput(big);
	assert.ok(truncated.endsWith("]"));
	assert.ok(Buffer.byteLength(truncated, "utf8") < 60 * 1024);
	assert.equal(truncateOutput("small"), "small");
});
