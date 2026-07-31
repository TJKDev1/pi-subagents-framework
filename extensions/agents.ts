/**
 * Agent discovery: .agents/modes/*.md (AGENTS-1) + .pi/agents/*.md + ~/.pi/agent/agents/*.md.
 * Precedence on name conflict: modes > project > user.
 * No pi imports (only node builtins) so `node --test` runs without node_modules.
 */

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

export type AgentSource = "modes" | "project" | "user";

export interface AgentConfig {
	name: string;
	description: string;
	model?: string;
	systemPrompt: string;
	source: AgentSource;
	filePath: string;
}

/** Flat-string YAML frontmatter parser (id/title/name/description/model). Block scalars are ignored. */
export function parseFrontmatter(content: string): {
	frontmatter: Record<string, string>;
	body: string;
} {
	const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
	if (!match) return { frontmatter: {}, body: content };
	const frontmatter: Record<string, string> = {};
	for (const line of match[1].split(/\r?\n/)) {
		const kv = line.match(/^(\w[\w-]*):\s*(.*)$/);
		if (!kv) continue;
		let value = kv[2].trim();
		if (
			(value.startsWith('"') && value.endsWith('"')) ||
			(value.startsWith("'") && value.endsWith("'"))
		) {
			value = value.slice(1, -1);
		}
		if (value && value !== ">-" && value !== "|") frontmatter[kv[1]] = value;
	}
	return { frontmatter, body: match[2].trim() };
}

function firstBodyLine(body: string): string {
	for (const line of body.split("\n")) {
		const t = line.trim();
		if (t) return t.replace(/^#+\s*/, "").trim();
	}
	return "";
}

function readDir(dir: string): fs.Dirent[] {
	try {
		return fs.readdirSync(dir, { withFileTypes: true });
	} catch {
		return [];
	}
}

/** Nearest ancestor of cwd (cwd itself first) containing <segments...> as a directory, else null. */
function nearestDir(cwd: string, ...segments: string[]): string | null {
	let current = cwd;
	for (;;) {
		const candidate = path.join(current, ...segments);
		try {
			if (fs.statSync(candidate).isDirectory()) return candidate;
		} catch {
			/* not a directory */
		}
		const parent = path.dirname(current);
		if (parent === current) return null;
		current = parent;
	}
}

/** AGENTS-1 modes: frontmatter id/title (+optional policy), body = system prompt. Description derives from title or first body line. */
function loadModes(cwd: string): AgentConfig[] {
	const dir = nearestDir(cwd, ".agents", "modes");
	if (!dir) return [];
	const agents: AgentConfig[] = [];
	for (const entry of readDir(dir)) {
		if (!entry.name.endsWith(".md")) continue;
		const filePath = path.join(dir, entry.name);
		let content: string;
		try {
			content = fs.readFileSync(filePath, "utf-8");
		} catch {
			continue;
		}
		const { frontmatter, body } = parseFrontmatter(content);
		const id = frontmatter.id?.trim();
		if (!id) continue;
		agents.push({
			name: id,
			description: frontmatter.title?.trim() || firstBodyLine(body) || id,
			systemPrompt: body,
			source: "modes",
			filePath,
		});
	}
	return agents;
}

/** pi-native agent dirs: frontmatter name/description/model. `tools` frontmatter is ignored (full capability by design). */
function loadPiAgents(dir: string, source: "project" | "user"): AgentConfig[] {
	const agents: AgentConfig[] = [];
	for (const entry of readDir(dir)) {
		if (!entry.name.endsWith(".md")) continue;
		const filePath = path.join(dir, entry.name);
		let content: string;
		try {
			content = fs.readFileSync(filePath, "utf-8");
		} catch {
			continue;
		}
		const { frontmatter, body } = parseFrontmatter(content);
		const name = frontmatter.name?.trim();
		if (!name) continue;
		agents.push({
			name,
			description:
				frontmatter.description?.trim() || firstBodyLine(body) || name,
			model: frontmatter.model,
			systemPrompt: body,
			source,
			filePath,
		});
	}
	return agents;
}

/**
 * Discover all subagent definitions. Precedence on name conflicts: .agents/modes >
 * .pi/agents (nearest ancestor) > ~/.pi/agent/agents.
 * `userAgentsDir` is injectable for tests (defaults to pi's user agent dir).
 */
export function discoverAgents(
	cwd: string,
	userAgentsDir = path.join(os.homedir(), ".pi", "agent", "agents"),
): AgentConfig[] {
	const byName = new Map<string, AgentConfig>();
	const add = (agents: AgentConfig[]) => {
		for (const agent of agents) byName.set(agent.name, agent);
	};
	add(loadPiAgents(userAgentsDir, "user"));
	const projectDir = nearestDir(cwd, ".pi", "agents");
	if (projectDir) add(loadPiAgents(projectDir, "project"));
	add(loadModes(cwd));
	return [...byName.values()];
}
