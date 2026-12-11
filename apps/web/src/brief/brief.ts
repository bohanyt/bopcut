// A project's Brief: what the person wants to make and the sources for it (links, documents, notes).
// Shared by the editor's Brief tab and the server; the AI app reads it with MCP `get_brief`.

export const SOURCE_KINDS = ["link", "file", "document", "note"] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];
export type BriefSource = { id: string; kind: SourceKind; value: string; note?: string; by: "person" | "agent"; addedAt: string };
export type Brief = { goal: string; sources: BriefSource[]; updatedAt: string | null };

export const MAX_GOAL = 20_000;
export const MAX_SOURCE_VALUE = 50_000;
// New sources (the tab's Add, add_to_brief) stop at this many. Sources already in the Brief are never dropped
// to keep to it: a save racing an agent's addition can end a few over, and the person removes some.
export const MAX_SOURCES = 200;

export const emptyBrief = (): Brief => ({ goal: "", sources: [], updatedAt: null });

const ID = /^[\w-]{1,64}$/;

/** A source from outside (a request, the file), checked; null when it is not one. */
export function cleanSource(value: unknown, fallback: { by: "person" | "agent"; addedAt: string; id: () => string }): BriefSource | null {
	const raw = (value ?? {}) as Partial<BriefSource>;
	if (!SOURCE_KINDS.includes(raw.kind as SourceKind) || typeof raw.value !== "string" || !raw.value.trim()) return null;
	const note = typeof raw.note === "string" && raw.note.trim() ? raw.note.slice(0, 2000) : undefined;
	return {
		id: typeof raw.id === "string" && ID.test(raw.id) ? raw.id : fallback.id(),
		kind: raw.kind as SourceKind,
		value: raw.value.slice(0, MAX_SOURCE_VALUE),
		...(note && { note }),
		by: raw.by === "agent" || raw.by === "person" ? raw.by : fallback.by,
		addedAt: typeof raw.addedAt === "string" && raw.addedAt ? raw.addedAt : fallback.addedAt,
	};
}

/**
 * The goal a person's save leaves, given the stored goal their typing started from (`baseGoal`). When
 * the stored goal changed since then (another tab, a file edit): kept if the person did not change
 * theirs; kept too if both changed, and `conflict` tells the tab, so neither text is lost silently.
 * Without `baseGoal` (an older tab) the person's goal is saved.
 */
export function mergeGoal(stored: string, goal: string, baseGoal: string | null | undefined): { goal: string; conflict: boolean } {
	const mine = goal.slice(0, MAX_GOAL);
	if (typeof baseGoal !== "string" || stored === baseGoal.slice(0, MAX_GOAL) || stored === mine) return { goal: mine, conflict: false };
	return { goal: stored, conflict: mine !== baseGoal.slice(0, MAX_GOAL) };
}

/**
 * The person's save, made from the Brief as it was at `base`: their goal (see mergeGoal) and their list
 * of sources, plus sources the agent added after `base` (not in their list yet), so neither side loses work.
 */
export function mergePersonSave(stored: Brief, save: { goal: string; sources: BriefSource[]; base: string | null; baseGoal?: string | null }, now: string): Brief {
	const kept = new Set(save.sources.map((source) => source.id));
	const later = stored.sources.filter((source) => !kept.has(source.id) && (save.base === null || source.addedAt > save.base));
	return { goal: mergeGoal(stored.goal, save.goal, save.baseGoal).goal, sources: [...save.sources, ...later], updatedAt: now };
}

/**
 * The tab's sources once a save comes back: the person's list as it is now (edits made while the save
 * was on its way stay), then the sources the save brought in that the person has not seen (the agent's).
 */
export function afterSave(current: BriefSource[], sent: BriefSource[], merged: BriefSource[]): BriefSource[] {
	const seen = new Set([...sent, ...current].map((source) => source.id));
	const stored = new Map(merged.map((source) => [source.id, source]));
	return [...current.map((source) => stored.get(source.id) ?? source), ...merged.filter((source) => !seen.has(source.id))];
}

/** An id for a source the person adds, so the tab and the stored Brief agree on it. */
export const newSourceId = () =>
	globalThis.crypto?.randomUUID?.().replace(/-/g, "") ?? `${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
