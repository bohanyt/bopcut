// The drafts agents sent over MCP that nothing applied yet: one file each, `drafts/<projectId>.<rev>.json`,
// so agents on two projects (or two agents on one) never push each other's drafts away. An editor takes its
// project's drafts one after another, in the order they came. `draft.json`, which scripts write themselves,
// is one more waiting draft: of the project it names, or of whichever project is open.
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { atomicWrite, readJson } from "@/services/storage/server/files";
import { claimDraftRev, draftHolder, hiddenDraftsOf } from "./draft-claims";
import { consumeAppliedDraft, draftResultFile, recordDraftResult } from "./draft-store";
import { MORE_DRAFTS_HEADER } from "./inbox-types";
import { fileInside } from "./inside";

const FOLDER = "drafts";
const QUEUED = /^([\w-]{1,128})\.([\w-]{1,128})\.json$/;

export type QueuedDraft = { projectId: string; rev: string; /** Relative to the workspace. */ file: string; /** When it came. */ at: number };
type Json = Record<string, unknown>;

/** A workspace file as JSON, or null when it is missing or half written. A link out of the workspace fails. */
export async function readWorkspaceJson(workspace: string, name: string): Promise<Json | null> {
	const file = await fileInside(workspace, name);
	if (!file) return null;
	try {
		const value = await readJson(file);
		return value && typeof value === "object" ? value : null;
	} catch (error) {
		if (error instanceof SyntaxError) return null;
		throw error;
	}
}

/** The drafts in the queue, the oldest first: all of them, or one project's. */
export async function queuedDrafts(workspace: string, projectId?: string): Promise<QueuedDraft[]> {
	const names = await fs.readdir(path.join(workspace, FOLDER)).catch((error) => {
		if (error?.code === "ENOENT") return [] as string[];
		throw error;
	});
	const drafts = await Promise.all(names.map(async (name) => {
		const [, project, rev] = QUEUED.exec(name) ?? [];
		if (!project || (projectId !== undefined && project !== projectId)) return null;
		const file = path.join(FOLDER, name);
		const stat = await fs.stat(path.join(workspace, file)).catch(() => null);
		return stat?.isFile() ? { projectId: project, rev, file, at: stat.mtimeMs } : null;
	}));
	return drafts.filter((draft) => draft !== null).sort((a, b) => a.at - b.at || (a.rev < b.rev ? -1 : 1));
}

export async function queueDraft(workspace: string, draft: Json & { projectId: string; rev: string }, signal?: AbortSignal): Promise<void> {
	await atomicWrite(path.join(workspace, FOLDER, `${draft.projectId}.${draft.rev}.json`), JSON.stringify(draft), signal);
}

/** Moves a queued draft to drafts-applied/; false when it is gone already. */
async function moveAside(workspace: string, { file }: QueuedDraft, name: string): Promise<boolean> {
	const dir = path.join(workspace, "drafts-applied");
	await fs.mkdir(dir, { recursive: true });
	try {
		await fs.rename(path.join(workspace, file), path.join(dir, name));
		return true;
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
		throw error;
	}
}

/**
 * The same agent's draft of the project that has not applied yet goes to drafts-applied/ as superseded, so it can
 * still be read. Another agent's draft, and a script's draft.json, stay where they are and apply first.
 */
export async function supersedeDraft(workspace: string, projectId: string, client: string | undefined): Promise<{ rev: string; projectId: string } | undefined> {
	let replaced: { rev: string; projectId: string } | undefined;
	for (const draft of await queuedDrafts(workspace, projectId)) {
		const { client: sender } = (await readWorkspaceJson(workspace, draft.file)) ?? {};
		if (sender !== client) continue;
		if (await moveAside(workspace, draft, `superseded-${Date.now()}-${randomUUID().slice(0, 8)}.json`)) replaced = { rev: draft.rev, projectId };
	}
	return replaced;
}

/** The project's draft that waits under `rev`, in the queue or in draft.json, or null. */
export async function waitingDraft(workspace: string, projectId: string, rev: string): Promise<Json | null> {
	const queued = QUEUED.test(`${projectId}.${rev}.json`) ? await readWorkspaceJson(workspace, path.join(FOLDER, `${projectId}.${rev}.json`)) : null;
	if (queued) return queued;
	const own = await readWorkspaceJson(workspace, "draft.json");
	return own?.rev === rev && own.projectId === projectId ? own : null;
}

/** The project a waiting draft is for: undefined when no draft waits under `rev`, null for a draft.json that names none. */
export async function projectOfDraft(workspace: string, rev: string): Promise<string | null | undefined> {
	const queued = (await queuedDrafts(workspace)).find((draft) => draft.rev === rev);
	if (queued) return queued.projectId;
	const own = await readWorkspaceJson(workspace, "draft.json");
	return own?.rev === rev ? (typeof own.projectId === "string" ? own.projectId : null) : undefined;
}

/** A draft was answered: it goes to drafts-applied/, from the queue or from draft.json. Returns whether it was there. */
export async function putAwayDraft(workspace: string, rev: unknown): Promise<boolean> {
	if (typeof rev !== "string" || !rev) return false;
	const queued = (await queuedDrafts(workspace)).find((draft) => draft.rev === rev);
	if (queued) return moveAside(workspace, queued, `${rev}-${Date.now()}.json`);
	return (await consumeAppliedDraft(workspace, rev)) !== null;
}

/**
 * The editor that took the draft went away before it answered. Nobody else takes it then, as it may be on the timeline
 * already, so it is answered here: else whoever sent it would wait for good.
 */
export async function loseDraft(workspace: string, projectId: string, rev: string): Promise<void> {
	if (await readWorkspaceJson(workspace, draftResultFile(rev))) return;
	await recordDraftResult(workspace, { rev, projectId, applied: false, lost: true,
		error: "the editor was closed while it applied the draft, so it is not known whether the change was saved. Look at the timeline (get_status), and send the draft again if it is not there" });
	await putAwayDraft(workspace, rev);
}

/** Takes back a draft that still waits. False when an editor has it already, or had it. */
export async function withdrawDraft(workspace: string, projectId: string, rev: string): Promise<boolean> {
	if (!claimDraftRev({ rev, tab: "withdrawn" })) return false;
	const draft = (await queuedDrafts(workspace, projectId)).find((each) => each.rev === rev);
	return !!draft && moveAside(workspace, draft, `withdrawn-${rev}-${Date.now()}.json`);
}

/** Whether the project has a draft that an editor can still take, or that the hidden editor is applying. */
export async function hasDraftForEditor(workspace: string, projectId: string): Promise<boolean> {
	const own = await readWorkspaceJson(workspace, "draft.json").catch(() => null);
	if (own?.projectId === projectId) return true;
	const taken = hiddenDraftsOf(projectId);
	return (await queuedDrafts(workspace, projectId)).some(({ rev }) => draftHolder(rev) === undefined || taken.includes(rev));
}

/**
 * GET /api/agent/draft?projectId=…&tab=…&skip=…: the next draft for that project's tab, the oldest first. Passed over
 * are those the tab says it answered (`skip`) and those another editor took: one that was closed with a draft in hand
 * does not hold up the drafts after it. Without a project: draft.json as it is.
 */
export async function nextDraftResponse(workspace: string, query: URLSearchParams): Promise<Response> {
	const projectId = query.get("projectId"), tab = query.get("tab") ?? undefined, skip = new Set(query.getAll("skip"));
	const headers = { "Content-Type": "application/json", "Cache-Control": "no-store" };
	const own = path.join(workspace, "draft.json");
	if (!projectId) return new Response(await fs.readFile(own, "utf8").catch(() => "null"), { headers });
	const isFree = (rev: string) => !skip.has(rev) && [undefined, tab].includes(draftHolder(rev));

	const free: { text: string; at: number }[] = [];
	for (const draft of (await queuedDrafts(workspace, projectId)).filter(({ rev }) => isFree(rev))) {
		// Answered, and the server stopped before it was put away.
		if (await fs.access(path.join(workspace, draftResultFile(draft.rev))).then(() => true, () => false)) {
			await moveAside(workspace, draft, `${draft.rev}-${Date.now()}.json`);
			continue;
		}
		const file = await fileInside(workspace, draft.file);
		// Only the first one is sent; that there is another is all that is asked of the rest.
		if (file) free.push({ text: free.length ? "" : await fs.readFile(file, "utf8"), at: draft.at });
		if (free.length > 1) break;
	}
	const [stat, script] = await Promise.all([fs.stat(own).catch(() => null), fs.readFile(own, "utf8").catch(() => null)]);
	const named = script === null ? null : parsed(script);
	if (stat && script !== null && typeof named?.rev === "string" && (!named.projectId || named.projectId === projectId) && isFree(named.rev)) {
		free[!free.length || stat.mtimeMs < free[0].at ? "unshift" : "push"]({ text: script, at: stat.mtimeMs });
	}
	return new Response(free[0]?.text ?? "null", { headers: { ...headers, ...(free.length > 1 && { [MORE_DRAFTS_HEADER]: "1" }) } });
}

function parsed(text: string): Json | null {
	try {
		const value = JSON.parse(text);
		return value && typeof value === "object" ? value : null;
	} catch {
		return null;
	}
}
