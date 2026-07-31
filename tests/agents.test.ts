import assert from "node:assert/strict";
import { test } from "node:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { discoverAgents } from "../extensions/agents.ts";

function fixture(): string {
	return fs.mkdtempSync(path.join(os.tmpdir(), "pi-subagents-test-"));
}

function write(p: string, content: string): void {
	fs.mkdirSync(path.dirname(p), { recursive: true });
	fs.writeFileSync(p, content);
}

test("modes win name conflicts, project over user; description derives from title", () => {
	const root = fixture();
	const userDir = path.join(root, "user-agents");
	write(
		path.join(userDir, "planner.md"),
		"---\nname: planner\ndescription: User planner\n---\nuser prompt\n",
	);
	write(
		path.join(root, ".pi", "agents", "planner.md"),
		"---\nname: planner\ndescription: Project planner\n---\nproject prompt\n",
	);
	write(
		path.join(root, ".agents", "modes", "planner.md"),
		"---\nid: planner\ntitle: Planner\n---\nmodes prompt\n",
	);
	write(
		path.join(root, ".agents", "modes", "scout.md"),
		"---\nid: scout\ntitle: Scout\n---\nscout prompt\n",
	);

	const agents = discoverAgents(root, userDir);
	assert.equal(agents.length, 2);

	const planner = agents.find((a) => a.name === "planner");
	assert.ok(planner);
	assert.equal(planner.source, "modes");
	assert.equal(planner.systemPrompt, "modes prompt");
	assert.equal(planner.description, "Planner");

	const scout = agents.find((a) => a.name === "scout");
	assert.ok(scout);
	assert.equal(scout.source, "modes");
});

test("project agents override user agents when no mode conflicts", () => {
	const root = fixture();
	const userDir = path.join(root, "user-agents");
	write(
		path.join(userDir, "worker.md"),
		"---\nname: worker\ndescription: User worker\n---\nuser prompt\n",
	);
	write(
		path.join(root, ".pi", "agents", "worker.md"),
		"---\nname: worker\ndescription: Project worker\n---\nproject prompt\n",
	);

	const agents = discoverAgents(root, userDir);
	assert.equal(agents.length, 1);
	assert.equal(agents[0].source, "project");
	assert.equal(agents[0].systemPrompt, "project prompt");
});

test("pi-native agents: model honored, tools ignored, description falls back to first body line", () => {
	const root = fixture();
	const userDir = path.join(root, "user-agents");
	write(
		path.join(userDir, "reviewer.md"),
		'---\nname: reviewer\ndescription: "Reviews: code"\nmodel: claude-haiku-4-5\ntools: read, grep\n---\nreview prompt\n',
	);
	write(
		path.join(userDir, "worker.md"),
		"---\nname: worker\n---\n# Worker\n\nworker prompt\n",
	);

	const agents = discoverAgents(root, userDir);
	assert.equal(agents.length, 2);

	const reviewer = agents.find((a) => a.name === "reviewer");
	assert.ok(reviewer);
	assert.equal(reviewer.source, "user");
	assert.equal(reviewer.model, "claude-haiku-4-5");
	assert.equal(reviewer.description, "Reviews: code");
	assert.equal(reviewer.systemPrompt, "review prompt");
	assert.ok(!("tools" in reviewer));

	const worker = agents.find((a) => a.name === "worker");
	assert.ok(worker);
	assert.equal(worker.description, "Worker");
});

test("mode files without id are skipped; discovery works from a nested cwd", () => {
	const root = fixture();
	write(
		path.join(root, ".agents", "modes", "scout.md"),
		"---\nid: scout\ntitle: Scout\n---\nscout prompt\n",
	);
	write(
		path.join(root, ".agents", "modes", "broken.md"),
		"---\ntitle: No id\n---\nbody\n",
	);

	const agents = discoverAgents(
		path.join(root, "src", "deep"),
		path.join(root, "empty-user"),
	);
	assert.equal(agents.length, 1);
	assert.equal(agents[0].name, "scout");
});
