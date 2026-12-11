// The Brief on disk: `AGENT_WORKSPACE/briefs/<projectId>.json`. Writes of one project's Brief run one
// after another (the editor's saves and the agent's additions come through different routes).
import path from "node:path";
import { randomUUID } from "node:crypto";
import { atomicWrite, readJson } from "@/services/storage/server/files";
import { type Brief, type BriefSource, MAX_GOAL, MAX_SOURCES, cleanSource, emptyBrief, mergeGoal, mergePersonSave } from "./brief";

export const briefFile = (workspace: string, projectId: string) => path.join(workspace, "briefs", `${projectId}.json`);

const queue: Map<string, Promise<unknown>> = ((globalThis as { __bopcutBriefWrites?: Map<string, Promise<unknown>> }).__bopcutBriefWrites ??= new Map());
function serialized<T>(file: string, work: () => Promise<T>): Promise<T> {
	const run = (queue.get(file) ?? Promise.resolve()).catch(() => {}).then(work);
	queue.set(file, run);
	return run.finally(() => {
		if (queue.get(file) === run) queue.delete(file);
	});
}

const newId = () => randomUUID().replace(/-/g, "").slice(0, 16);

/** Now, but after the stored Brief's time: a save's base tells apart what came before and after it. */
function nextTime(stored: Brief): string {
	const now = Date.now();
	const last = stored.updatedAt ? Date.parse(stored.updatedAt) : Number.NaN;
	return new Date(Number.isFinite(last) && last >= now ? last + 1 : now).toISOString();
}

/** The stored Brief (empty when there is none), with malformed sources left out. */
export async function readBrief(workspace: string, projectId: string): Promise<Brief> {
	const raw = await readJson(briefFile(workspace, projectId)).catch(() => null) as Partial<Brief> | null;
	if (!raw || typeof raw !== "object") return emptyBrief();
	const addedAt = typeof raw.updatedAt === "string" ? raw.updatedAt : new Date(0).toISOString();
	return {
		goal: typeof raw.goal === "string" ? raw.goal.slice(0, MAX_GOAL) : "",
		sources: (Array.isArray(raw.sources) ? raw.sources : [])
			.map((source, index) => cleanSource(source, { by: "person", addedAt, id: () => `s${index}` }))
			.filter((source): source is BriefSource => source !== null),
		updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : null,
	};
}

/**
 * The person's save from the Brief tab, merged with what the agent added since `base`. `goalConflict`
 * (in the answer only) says the stored goal changed since `baseGoal` and was kept over theirs.
 */
export function savePersonBrief(workspace: string, projectId: string, save: { goal: unknown; sources: unknown; base: unknown; baseGoal?: unknown }): Promise<Brief & { goalConflict?: true }> {
	const file = briefFile(workspace, projectId);
	return serialized(file, async () => {
		const stored = await readBrief(workspace, projectId);
		const now = nextTime(stored);
		// A source keeps when it was added; one new to the Brief is added now (whatever the tab says).
		const known = new Map(stored.sources.map((source) => [source.id, source]));
		const sources = (Array.isArray(save.sources) ? save.sources : [])
			.map((source) => cleanSource(source, { by: "person", addedAt: now, id: newId }))
			.filter((source): source is BriefSource => source !== null)
			.map((source) => ({ ...source, by: known.get(source.id)?.by ?? "person", addedAt: known.get(source.id)?.addedAt ?? now }));
		const goal = typeof save.goal === "string" ? save.goal : "";
		const baseGoal = typeof save.baseGoal === "string" ? save.baseGoal : null;
		const brief = mergePersonSave(stored, { goal, sources, base: typeof save.base === "string" ? save.base : null, baseGoal }, now);
		// The tab adds up to MAX_SOURCES; a client sending far more new sources is refused. Saves that only
		// remove sources or change the goal always pass, so a full Brief never blocks the person.
		const added = sources.filter((source) => !known.has(source.id)).length;
		if (added > 0 && brief.sources.length > SAVE_CEILING) throw new BriefFullError(stored.sources.length, added);
		await atomicWrite(file, JSON.stringify(brief, null, 1));
		return mergeGoal(stored.goal, goal, baseGoal).conflict ? { ...brief, goalConflict: true } : brief;
	});
}

/** No save adds sources past this; above MAX_SOURCES only to leave room for a save racing an agent's addition. */
const SAVE_CEILING = 2 * MAX_SOURCES;

/** An addition that would take the Brief past MAX_SOURCES: nothing of it is added. */
export class BriefFullError extends Error {
	constructor(has: number, adding: number) {
		super(`Nothing was added: the Brief takes new sources up to ${MAX_SOURCES} and has ${has}; this addition had ${adding}. Ask the person to remove some, or add fewer.`);
		this.name = "BriefFullError";
	}
}

/** An addition with no usable source: nothing is written. */
export class BriefSourcesError extends Error {
	constructor() {
		super("Nothing was added: none of these sources could be used. Each needs kind link, file, document or note, and a value that is not empty.");
		this.name = "BriefSourcesError";
	}
}

/**
 * Sources or questions an agent adds; they show as the agent's. Refused whole past MAX_SOURCES
 * (BriefFullError) or when none can be used (BriefSourcesError). `added` and `skipped` say what happened.
 */
export function addAgentSources(workspace: string, projectId: string, sources: unknown[]): Promise<Brief & { added: number; skipped: number }> {
	const file = briefFile(workspace, projectId);
	return serialized(file, async () => {
		const current = await readBrief(workspace, projectId);
		const now = nextTime(current);
		const added = sources
			.map((source) => cleanSource({ ...(source as object), by: "agent", id: undefined }, { by: "agent", addedAt: now, id: newId }))
			.filter((source): source is BriefSource => source !== null)
			.map((source) => ({ ...source, by: "agent" as const, addedAt: now }));
		if (!added.length) throw new BriefSourcesError();
		if (current.sources.length + added.length > MAX_SOURCES) throw new BriefFullError(current.sources.length, added.length);
		const brief = { ...current, sources: [...current.sources, ...added], updatedAt: now };
		await atomicWrite(file, JSON.stringify(brief, null, 1));
		return { ...brief, added: added.length, skipped: sources.length - added.length };
	});
}
