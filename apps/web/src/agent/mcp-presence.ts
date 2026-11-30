// Which AI app is connected over MCP, and what it did last per project, for the Setup checklist and
// the editor's indicator. Kept once per server process (route handlers can load their own copy of a
// module) and in memory only: it says who is around now, not a history.
export type McpClient = { name: string; version?: string };
export type McpActivity = { client: McpClient | null; tool: string; at: number };

type Presence = { client: McpClient | null; connectedAt: number | null; lastAt: number | null; projects: Map<string, McpActivity> };

const presence: Presence = ((globalThis as { __bopcutMcpPresence?: Presence }).__bopcutMcpPresence ??= {
	client: null, connectedAt: null, lastAt: null, projects: new Map(),
});

/** An app started an MCP session (`initialize`), with the name it gives itself. */
export function noteMcpClient(clientInfo: unknown, now = Date.now()): void {
	const info = (clientInfo ?? {}) as { name?: unknown; title?: unknown; version?: unknown };
	const name = typeof info.title === "string" && info.title.trim() ? info.title : typeof info.name === "string" ? info.name : "";
	presence.client = name ? { name: name.slice(0, 80), ...(typeof info.version === "string" && { version: info.version.slice(0, 40) }) } : null;
	presence.connectedAt = now;
	presence.lastAt = now;
}

/** A tool call, on a project when it names one. */
export function noteMcpCall(tool: string, projectId: unknown, now = Date.now()): void {
	presence.lastAt = now;
	if (typeof projectId === "string" && /^[\w-]{1,128}$/.test(projectId)) {
		presence.projects.set(projectId, { client: presence.client, tool, at: now });
		if (presence.projects.size > 200) presence.projects.delete(presence.projects.keys().next().value as string);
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
