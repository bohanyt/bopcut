// Which AI app is connected over MCP, and what it did last per project, for the Setup checklist and
// the editor's indicator. Kept once per server process (route handlers can load their own copy of a
// module) and in memory only: it says who is around now, not a history.
export type McpClient = { name: string; version?: string };
/** What a change tool's answer said: the editor applied it, or refused it. Unset while unknown. */
export type McpOutcome = "applied" | "notApplied";
export type McpActivity = { client: McpClient | null; tool: string; at: number; outcome?: McpOutcome };

/** The tools whose answer can confirm a change: a draft the editor answered, timeline ops, the script. */
const CHANGE_TOOLS = new Set(["submit_draft", "get_draft_result", "apply_ops", "set_script"]);

/**
 * Whether a change tool's answer confirms the change. A draft counts only once the editor answered it
 * (a draft still waiting says nothing); timeline ops count when at least one went in.
 */
export function mcpOutcome(tool: string, result: unknown): McpOutcome | undefined {
	if (!CHANGE_TOOLS.has(tool) || !result || typeof result !== "object") return undefined;
	const value = (result as { structuredContent?: unknown }).structuredContent as Record<string, unknown> | undefined;
	if (!value || typeof value !== "object") return undefined;
	if (tool === "set_script") return typeof value.lines === "number" ? "applied" : undefined;
	if (tool === "apply_ops") return typeof value.applied === "number" ? (value.applied > 0 ? "applied" : "notApplied") : undefined;
	return value.answered === true ? (value.applied === true ? "applied" : "notApplied") : undefined;
}

type Presence = {
	client: McpClient | null; connectedAt: number | null; lastAt: number | null; projects: Map<string, McpActivity>;
	/** Called with each tool call on a project, so open editor tabs can show it at once. */
	listeners: Set<(projectId: string, activity: McpActivity) => void>;
};

const presence: Presence = ((globalThis as { __bopcutMcpPresence?: Presence }).__bopcutMcpPresence ??= {
	client: null, connectedAt: null, lastAt: null, projects: new Map(), listeners: new Set(),
});
presence.listeners ??= new Set();

/** Calls `listener` with each AI tool call on a project, until the returned function is called. */
export function onProjectActivity(listener: (projectId: string, activity: McpActivity) => void): () => void {
	presence.listeners.add(listener);
	return () => presence.listeners.delete(listener);
}

/** An app started an MCP session (`initialize`), with the name it gives itself. */
export function noteMcpClient(clientInfo: unknown, now = Date.now()): void {
	const info = (clientInfo ?? {}) as { name?: unknown; title?: unknown; version?: unknown };
	const name = typeof info.title === "string" && info.title.trim() ? info.title : typeof info.name === "string" ? info.name : "";
	presence.client = name ? { name: name.slice(0, 80), ...(typeof info.version === "string" && { version: info.version.slice(0, 40) }) } : null;
	presence.connectedAt = now;
	presence.lastAt = now;
}

/** A tool call, on a project when it names one; again with its outcome once a change is confirmed. */
export function noteMcpCall(tool: string, projectId: unknown, now = Date.now(), outcome?: McpOutcome): void {
	presence.lastAt = now;
	if (typeof projectId === "string" && /^[\w-]{1,128}$/.test(projectId)) {
		const activity: McpActivity = { client: presence.client, tool, at: now, ...(outcome && { outcome }) };
		presence.projects.set(projectId, activity);
		if (presence.projects.size > 200) presence.projects.delete(presence.projects.keys().next().value as string);
		for (const listener of presence.listeners) listener(projectId, activity);
	}
}

/** The connected app and when it was last heard from; null before any app talked to this server. */
export function mcpPresence(): { client: McpClient | null; lastAt: number } | null {
	return presence.lastAt === null ? null : { client: presence.client, lastAt: presence.lastAt };
}

/** What an AI did last on a project, if anything since the server started. */
export function projectActivity(projectId: string): McpActivity | null {
	return presence.projects.get(projectId) ?? null;
}

/** For tests. */
export function resetMcpPresence(): void {
	presence.client = null;
	presence.connectedAt = null;
	presence.lastAt = null;
	presence.projects.clear();
}
