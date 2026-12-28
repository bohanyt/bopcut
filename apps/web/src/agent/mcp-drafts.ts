import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { projectDir } from "@/services/storage/server/files";
import type { HiddenEditorState } from "./hidden-editor";
import { takenByTab } from "./draft-claims";
import { loseDraft, projectOfDraft, queueDraft, readWorkspaceJson, supersedeDraft, waitingDraft, withdrawDraft } from "./draft-queue";
import { draftResultFile } from "./draft-store";
import type { DraftOp } from "./draft";
import { meantOp } from "./op-fields";
import { measureHeldFields } from "./held-field";
import { heldOfVideo } from "./held-measure";
import { wakeTabs } from "./wake-server";

/**
 * Draft tools of the MCP server. A draft waits in the workspace's queue (draft-queue.ts); the project's open
 * editor applies it as one Undo step and writes its result.
 */

type Args = Record<string, unknown>;
export type DraftContext = {
	workspace: string;
	signal: AbortSignal;
	/** Which agent asks (its MCP session, and the job of it): a new draft replaces only its own waiting one. */
	client?: string;
	/** For a job, which can be cancelled: its drafts that still wait are taken back then. Told what is on the timeline all the same. */
	onStays?: (what: string) => void;
	/**
	 * Whether an editor tab of the project answered in the last few seconds; null while the editor's
	 * server has just started, when an open tab may still be connecting again.
	 */
	editorOpen: (projectId: string) => Promise<boolean | null>;
	/** How long submit_draft waits for the open editor, and get_draft_result by default. */
	waitMs: number;
	/** Opens the project in the hidden editor when no tab has it open; null leaves the draft waiting for a tab. */
	openHidden?: ((projectId: string) => Promise<HiddenEditorState>) | null;
	/**
	 * With no tab open, applies the waiting draft on the server when it can (agent/server-draft.ts) and
	 * answers its result; null when the draft is for the hidden editor.
	 */
	applyOnServer?: ((projectId: string, rev: string) => Promise<Record<string, unknown> | null>) | null;
	/** AGENT_FILES_ROOT, where a video named in a clip's `held` is looked for; without it only the project's media. */
	filesRoot?: string;
	/** Measures how the camera of a video moves (held-measure.ts); another one in tests. */
	measureHeld?: (input: { video: string; start?: number; seconds?: number }, projectId: string) => Promise<{ curve: string }>;
};
type Outcome = { value: Record<string, unknown>; isError?: boolean };
type Replaced = { rev: string; projectId: string };

export const MAX_DRAFT_OPS = 10_000;
export const MAX_DRAFT_WAIT_SECONDS = 50;
/** The editor looks for a draft every 2 s. */
const CHECK_MS = 500;
/** How often a draft that waits asks again whether its open tab is still there, or the hidden editor is free. */
const TAB_CHECK_MS = 2000;
/** A tab that took a draft and is closed since may still be saving it, for this long at most. */
const CLOSED_TAB_MS = 60_000;
/** A tab that has had a draft for this long was maybe loaded again meanwhile, and the draft is gone with it. */
const LONG_TAKEN_MS = 120_000;
/** How often the hidden editor is opened for one draft: one that keeps closing is not opened without end. */
const MAX_OPENS = 3;

function checkDraft(args: Args) {
	const { ops, label, sceneId, basedOn, atomic, onConflict } = args;
	if (!Array.isArray(ops) || !ops.length || ops.length > MAX_DRAFT_OPS ||
		ops.some((op) => !op || typeof op !== "object" || Array.isArray(op) || typeof (op as Args).op !== "string")) {
		throw new Error(`Pass ops as a list of 1 to ${MAX_DRAFT_OPS} draft ops, each with its "op".`);
	}
	if (label !== undefined && (typeof label !== "string" || !label.trim() || label.length > 200)) {
		throw new Error("Pass label as a short name of up to 200 characters.");
	}
	if (basedOn !== undefined && (typeof basedOn !== "string" || !basedOn.trim())) {
		throw new Error("Pass basedOn as the syncedAt of the snapshot from get_status.");
	}
	if (sceneId !== undefined && (typeof sceneId !== "string" || !/^[\w-]{1,128}$/.test(sceneId))) {
		throw new Error("Pass sceneId as the id of one of the project's scenes (list_mixes).");
	}
	if (atomic !== undefined && typeof atomic !== "boolean") throw new Error("Pass atomic as true or false.");
	if (onConflict !== undefined && onConflict !== "keep" && onConflict !== "refuse") throw new Error("Pass onConflict as keep or refuse.");
	return {
		...(typeof label === "string" && { label: label.trim() }),
		...(typeof sceneId === "string" && { sceneId }),
		...(basedOn !== undefined && { basedOn }),
		...(atomic !== undefined && { atomic }),
		...(onConflict !== undefined && { onConflict }),
		// The readers that go over the ops before the draft runs see what is meant too.
		ops: (ops as DraftOp[]).map(meantOp),
	};
}

export async function submitDraft(args: Args, projectId: string, context: DraftContext): Promise<Outcome> {
	await fs.access(path.join(projectDir(projectId), "project.json")).catch(() => {
		throw new Error("Project was not found on disk. Pass a projectId from list_projects.");
	});
	const fields = checkDraft(args);
	// A clip held by hand like a video: the video's movement is measured here, and the draft carries its curve.
	const measure = context.measureHeld ?? ((input: { video: string; start?: number; seconds?: number }, id: string) => heldOfVideo(input, { filesRoot: context.filesRoot ?? context.workspace, projectId: id, signal: context.signal }));
	fields.ops = (await measureHeldFields(fields.ops as unknown as Record<string, unknown>[], (op, index) => `ops[${index}] (${String(op.op)})`, (input) => measure(input, projectId))).map((op) => meantOp(op as unknown as DraftOp));
	const rev = `mcp-${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`;
	const replaced = await supersedeDraft(context.workspace, projectId, context.client);
	await queueDraft(context.workspace, { schema: "opencut-agent-draft-1", rev, projectId, ...(context.client && { client: context.client }), ...fields }, context.signal);
	// The open tab applies it now.
	wakeTabs("draft", projectId);
	const name = `"${fields.label ?? "a change"}"`;
	try {
		const outcome = await draftStatus({ rev, projectId, waitMs: context.waitMs, replaced }, context);
		if (outcome.value.applied === true) context.onStays?.(`${name} was on the timeline by then and stays there: one Undo takes it back.`);
		return outcome;
	} catch (error) {
		if (context.onStays && context.signal.aborted && !(await withdrawDraft(context.workspace, projectId, rev))) {
			context.onStays(`An editor was applying ${name} already, so it may be on the timeline: look at get_status.`);
		}
		throw error;
	}
}

/** How long the editor may take from a draft's result to the snapshot that shows it, at most. */
const SNAPSHOT_AFTER_MS = 4000;
/** Reads a project's snapshot again until it shows the draft that was just applied: an editor writes it shortly after the draft's result. */
export async function afterDraft<T>(read: () => Promise<T>, syncedAt: (answer: T) => unknown, { workspace, projectId, signal }: { workspace: string; projectId: string; signal: AbortSignal }): Promise<T> {
	const result = await readWorkspaceJson(workspace, "draft-result.json"), applied = result?.projectId === projectId && result.applied === true ? Date.parse(String(result.savedAt ?? result.appliedAt)) : NaN;
	for (;;) {
		const answer = await read(), shown = Date.parse(String(syncedAt(answer)));
		if (Number.isNaN(applied) || shown >= applied || Date.now() - applied > SNAPSHOT_AFTER_MS) return answer;
		await sleep(CHECK_MS, undefined, { signal });
	}
}

export function draftResult(args: Args, projectId: string, context: DraftContext): Promise<Outcome> {
	const { rev, waitSeconds } = args;
	if (typeof rev !== "string" || !/^[\w-]{1,128}$/.test(rev)) throw new Error("Pass the rev that submit_draft returned.");
	if (waitSeconds !== undefined && (typeof waitSeconds !== "number" || !(waitSeconds >= 0 && waitSeconds <= MAX_DRAFT_WAIT_SECONDS))) {
		throw new Error(`Pass waitSeconds from 0 to ${MAX_DRAFT_WAIT_SECONDS}.`);
	}
	return draftStatus({ rev, projectId, waitMs: waitSeconds === undefined ? context.waitMs : waitSeconds * 1000 }, context);
}

/** The editor's result once it is there; until then, while the project is open, checks again until the wait ends. */
async function draftStatus({ rev, projectId, waitMs, replaced }: { rev: string; projectId: string; waitMs: number; replaced?: Replaced },
	context: DraftContext): Promise<Outcome> {
	const deadline = Date.now() + waitMs;
	const extra = replaced ? { replacedDraft: replaced } : {};
	let open: boolean | undefined;
	let askAgainAt = Infinity;
	let gone = false;
	let hidden: HiddenEditorState | undefined;
	let askHiddenAt = 0;
	let opens = 0;
	let triedServer = false;
	let missing = false;
	for (;;) {
		// The latest result, or this draft's own one when a later draft's result came after it.
		const latest = await readWorkspaceJson(context.workspace, "draft-result.json");
		const result = latest?.rev === rev ? latest : await readWorkspaceJson(context.workspace, draftResultFile(rev));
		if (result?.rev === rev) {
			if (result.projectId !== undefined && result.projectId !== projectId) {
				throw new Error(`Draft ${rev} belongs to project ${String(result.projectId)}.`);
			}
			return answered(rev, projectId, result, hidden ? { ...extra, hiddenEditor: hidden } : extra);
		}
		if (await waitingDraft(context.workspace, projectId, rev)) {
			missing = false;
			if (open === undefined) {
				const answer = await context.editorOpen(projectId);
				if (answer !== null) open = answer;
				if (open) askAgainAt = Date.now() + TAB_CHECK_MS;
			} else if (open && Date.now() >= askAgainAt) {
				// A tab counts as open for some seconds after it is closed: without asking again, the draft would wait
				// for a tab that is gone. Gone twice in a row, as a tab that is only loaded again comes back by then.
				const closed = await context.editorOpen(projectId) === false;
				if (closed && gone) open = false;
				gone = closed;
				askAgainAt = Date.now() + TAB_CHECK_MS;
			}
			if (open === undefined) {
				// Just after a restart, a tab that has the project open may not have connected again yet. Applied
				// without it (by the server or the hidden editor), the draft would miss that tab's timeline and its
				// unsaved edits would clash with it. Wait for the tab instead; it applies the draft itself.
				if (Date.now() >= deadline) return waiting(rev, projectId, false, waitMs, { ...extra, reconnecting: true });
				await sleep(CHECK_MS, undefined, { signal: context.signal });
				continue;
			}
			const taken = takenByTab(rev);
			if (!open && taken !== undefined) {
				// Its tab closed the project with the draft in hand. No other editor may take it: it may be saved already.
				if (taken >= CLOSED_TAB_MS) {
					await loseDraft(context.workspace, projectId, rev);
					continue;
				}
				if (Date.now() >= deadline) return waiting(rev, projectId, open, waitMs, { ...extra, takenSeconds: Math.round(taken / 1000) });
				await sleep(CHECK_MS, undefined, { signal: context.signal });
				continue;
			}
			// No tab: a draft the server can apply by itself needs no hidden editor.
			if (!open && !hidden && !triedServer && context.applyOnServer) {
				triedServer = true;
				const result = await context.applyOnServer(projectId, rev).catch((error) => {
					console.error("[agent] Could not apply the draft on the server:", error);
					return null;
				});
				if (result) return answered(rev, projectId, result, extra);
			}
			// Asked again while the draft waits: the hidden editor may be free by now, or closed with the draft still waiting.
			if (!open && context.openHidden && opens < MAX_OPENS && (!hidden || Date.now() >= askHiddenAt)) {
				const now = await context.openHidden(projectId).catch((error) => {
					console.error("[agent] Could not open the hidden editor:", error);
					return undefined;
				});
				if (now === "opened") opens++;
				if (now !== "running" || hidden !== "opened") hidden = now ?? hidden;
				askHiddenAt = Date.now() + TAB_CHECK_MS;
			}
			if ((!open && !hidden) || Date.now() >= deadline) {
				return waiting(rev, projectId, open, waitMs, { ...extra, ...(hidden && { hiddenEditor: hidden }), ...(open && taken !== undefined && taken >= LONG_TAKEN_MS && { takenSeconds: Math.round(taken / 1000) }) });
			}
		} else if (missing && Date.now() >= deadline) {
			// Gone without a result of its own, also after the editor had time to write one.
			throw new Error(`Draft ${rev} is not waiting and has no result yet. ` +
				"A newer draft replaced it (see drafts-applied/superseded-*.json), or an editor that picked it up " +
				"before that has not finished: its result then appears in draft-results/.");
		} else {
			const owner = missing ? undefined : await projectOfDraft(context.workspace, rev);
			if (owner !== undefined && owner !== projectId) throw new Error(`Draft ${rev} belongs to project ${String(owner)}.`);
			// The editor moves the draft away just before it writes the result, and an editor that picked it
			// up before a newer draft replaced it can still be finishing it: wait as long as asked.
			missing = true;
		}
		await sleep(CHECK_MS, undefined, { signal: context.signal });
	}
}

/** The ops an applied draft left out, said with the good news: an agent that reads only "applied" would miss them. */
function leftOut(result: Record<string, unknown>): string {
	const ops = Array.isArray(result.results) ? result.results as ({ ok?: boolean; op?: string; error?: string } | null)[] : [];
	const at = ops.findIndex((op) => op?.ok !== true);
	if (at < 0) return "";
	const count = ops.filter((op) => op?.ok !== true).length;
	return ` ${count} of its ${ops.length} ops ${count === 1 ? "was" : "were"} refused and ${count === 1 ? "is" : "are"} NOT on the timeline: ` +
		`${count > 1 ? "the first, " : ""}ops[${at}] (${ops[at]?.op}): ${(ops[at]?.error ?? "not applied").slice(0, 300)}. Fix ${count === 1 ? "it" : "them"} and send only ${count === 1 ? "that op" : "those ops"} again.`;
}

function answered(rev: string, projectId: string, result: Record<string, unknown>, extra: Args): Outcome {
	const applied = result.applied === true;
	const saved = result.saved === true;
	const message = applied && result.timelineChanged === false
		? `Draft ${rev} is done; it changed nothing on the timeline, so there is no Undo step.`
		: applied && result.appliedOn === "server"
		? `Draft ${rev} applied by the server (no editor tab had the project open) and saved; a new snapshot is in get_status.`
		: applied
		? `Draft ${rev} applied as one Undo step${saved ? " and was saved" : `; the project is not saved yet${result.saveError ? `: ${String(result.saveError)}` : ""}`}.`
		: `Draft ${rev} was not applied${result.error ? `: ${String(result.error)}` : ""}.${result.stale ? " Read get_status again and send a new draft." : ""}`;
	return { value: { rev, projectId, answered: true, applied, message: applied ? message + leftOut(result) : message, ...extra, result }, isError: !applied };
}

function waiting(rev: string, projectId: string, open: boolean, waitMs: number, extra: Args): Outcome {
	const hidden = extra.hiddenEditor;
	const message = extra.reconnecting
		? `Draft ${rev} waits: the editor's server started moments ago, and a tab with project ${projectId} ` +
			"may still be connecting again (it then applies the draft). Call get_draft_result again in a few seconds."
		: extra.takenSeconds !== undefined
		? `An editor tab took draft ${rev} ${String(extra.takenSeconds)} s ago and has not answered. ${open
			? "It may still be loading media. If the tab was loaded again since, the draft is lost: when get_status does not show the change, send it again."
			: "It has closed the project since, and may still be saving. Call get_draft_result again."}`
		: open
		? `Draft ${rev} has not applied after ${Math.round(waitMs / 1000)} s. The editor waits while media load, a save is pending ` +
			"or the person drags on the timeline. Call get_draft_result again."
		: hidden === "opened" || hidden === "running"
			? `Draft ${rev} has not applied yet: no editor tab had project ${projectId} open, so a hidden editor ` +
				`${hidden === "opened" ? "is loading" : "has"} the saved project and applies the draft there (a project with much media ` +
				"takes longer to load). Call get_draft_result again."
			: hidden === "busy"
				? `Draft ${rev} waits: no editor tab of project ${projectId} is open, and the hidden editor is still busy ` +
					"with another project's draft. Call get_draft_result again in a moment."
				: `Draft ${rev} waits: no editor tab of project ${projectId} answered in the last few seconds, and drafts ` +
					"apply only in an open editor. Ask the person to open the project in the editor (a tab in the background can take " +
					"a minute), then call get_draft_result.";
	return { value: { rev, projectId, answered: false, editorOpen: open, message, ...extra } };
}
