import { promises as fs } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { dataRoot, readJson } from "@/services/storage/server/files";
import { PROJECT_SAVE_CONFLICT } from "@/services/storage/save-conflict";
import { hiddenDraftDone, hiddenDraftsOf } from "./draft-claims";
import { hasDraftForEditor, loseDraft } from "./draft-queue";
import { draftResultFile, projectResultFile } from "./draft-store";
import { launchBrowser, type RunningBrowser } from "./hidden-browser";

/**
 * The editor in a hidden browser, for drafts sent while no tab has their project open: it loads the
 * saved project, applies the draft as an open tab would (one Undo step, then a save) and is closed
 * once nothing waits for it. One at a time, on a browser profile of its own (the render browser may
 * be running).
 */

/** How long it stays open with no draft waiting, for the agent's next draft. */
export const HIDDEN_EDITOR_IDLE_MS = 60_000;
/** The longest it stays open, but for a draft it is applying then: that one gets as long again, twice. */
export const HIDDEN_EDITOR_MAX_MS = 15 * 60_000;
/** How often it looks whether that draft is done. */
const LAST_DRAFT_CHECK_MS = 5000;
/**
 * How long a tab that opened the project waits for one answer while the hidden editor finishes its draft:
 * a moment at first, so the tab can say what it waits for, then longer each time it asks again.
 */
export const HAND_OVER_WAIT_MS = { first: 300, again: 10_000 };
/** After its result, a draft's last small writes (its media's marks) get this long before the hidden editor closes. */
const LAST_WRITES_MS = 400;
/** A browser that does not go away holds the next one up no longer than this. */
const GONE_MS = 10_000;

export type HiddenEditorState = "opened" | "running" | "busy";
type Session = { projectId: string; workspace: string; browser: RunningBrowser; idle?: ReturnType<typeof setTimeout>; cap: ReturnType<typeof setTimeout> };

// Route modules can be separate copies: the open session is kept on the process. `turn` is the last request to open
// one: they go one after another. `closing` is the browser that is going away. Two browsers on the one profile are
// never both there: the second would hand its page to the first and end, and nothing would close that first one.
const store = globalThis as typeof globalThis & { __bopcutHiddenEditor?: { session?: Session; turn?: Promise<unknown>; closing?: Promise<void> } };
const state = (store.__bopcutHiddenEditor ??= {});

/** Whether a draft of the project still waits, or its result is not saved yet. */
async function stillNeeded(workspace: string, projectId: string) {
	const read = (name: string) => readJson(path.join(workspace, name)).catch(() => null) as Promise<Record<string, unknown> | null>;
	if (await hasDraftForEditor(workspace, projectId)) return true;
	// The project's own latest result: a later draft of another project may be the latest one overall.
	const result = (await read(projectResultFile(projectId))) ?? (await read("draft-result.json"));
	return result?.projectId === projectId && savesStill(result);
}

/** Applied and not saved yet: that is tried again there, except when the saved project changed meanwhile, which never lands. */
const savesStill = (result: Record<string, unknown>) => result.applied === true && result.saved !== true && result.saveError !== PROJECT_SAVE_CONFLICT;

/** The hidden editor is gone, with these drafts in hand: the ones it did not answer never will be. */
async function forgetDrafts({ workspace, projectId }: Session, revs: readonly string[]) {
	for (const rev of revs) {
		await loseDraft(workspace, projectId, rev).catch((error) => console.error(`[agent] Could not answer draft ${rev}, which the hidden editor left:`, error));
		hiddenDraftDone(rev);
	}
}

function stop(session: Session) {
	clearTimeout(session.idle);
	clearTimeout(session.cap);
	if (state.session === session) state.session = undefined;
	const taken = hiddenDraftsOf(session.projectId);
	const closing = session.browser.stop().catch(() => {}).then(() => forgetDrafts(session, taken));
	state.closing = closing;
	return closing;
}

function arm(session: Session, workspace: string, idleMs: number) {
	clearTimeout(session.idle);
	session.idle = setTimeout(async () => {
		if (state.session !== session) return;
		if (await stillNeeded(workspace, session.projectId).catch(() => false)) arm(session, workspace, idleMs);
		else void stop(session);
	}, idleMs);
}

/**
 * Opens the project in the hidden editor, or keeps the one already open for it. Another project's
 * hidden editor is closed first when nothing of it waits; otherwise the answer is "busy".
 */
export function openHiddenEditor(options: OpenOptions): Promise<HiddenEditorState> {
	const opening = (state.turn ?? Promise.resolve()).then(() => openNow(options));
	state.turn = opening.catch(() => {});
	return opening;
}

type OpenOptions = {
	projectId: string; origin: string; workspace: string;
	launch?: (url: string, profile: string) => RunningBrowser;
	profileRoot?: string; idleMs?: number; maxMs?: number;
};

async function openNow({ projectId, origin, workspace, launch = launchBrowser, profileRoot = dataRoot(),
	idleMs = HIDDEN_EDITOR_IDLE_MS, maxMs = HIDDEN_EDITOR_MAX_MS }: OpenOptions): Promise<HiddenEditorState> {
	const current = state.session;
	if (current?.projectId === projectId) {
		arm(current, workspace, idleMs);
		return "running";
	}
	if (current) {
		if (await stillNeeded(workspace, current.projectId)) return "busy";
		void stop(current);
	}
	await Promise.race([state.closing, sleep(GONE_MS, undefined, { ref: false })]);
	const profile = path.join(profileRoot, ".draft-browser");
	await fs.mkdir(profile, { recursive: true });
	// `as=agent`: it applies drafts beside whatever tab edits the project (one editor per project is for people's tabs).
	const browser = launch(new URL(`/editor/${encodeURIComponent(projectId)}?as=agent`, origin).href, profile);
	const latest = Date.now() + 3 * maxMs;
	const atTheLimit = async () => {
		const busy = Date.now() < latest && (await draftUnderWay(workspace, projectId).catch(() => false));
		if (state.session !== session) return;
		if (busy) session.cap = setTimeout(atTheLimit, Math.min(maxMs, LAST_DRAFT_CHECK_MS));
		else void stop(session);
	};
	const session: Session = { projectId, workspace, browser, cap: setTimeout(atTheLimit, maxMs) };
	state.session = session;
	void browser.exited.then(() => {
		if (state.session === session) {
			clearTimeout(session.idle);
			clearTimeout(session.cap);
			state.session = undefined;
			void forgetDrafts(session, hiddenDraftsOf(projectId));
		}
	});
	arm(session, workspace, idleMs);
	return "opened";
}

/** Whether the hidden editor is still applying or saving a draft it took for the project. */
async function draftUnderWay(workspace: string, projectId: string): Promise<boolean> {
	for (const rev of hiddenDraftsOf(projectId)) {
		const result = await (readJson(path.join(workspace, draftResultFile(rev))).catch(() => null) as Promise<Record<string, unknown> | null>);
		if (!result || savesStill(result)) return true;
		hiddenDraftDone(rev);
	}
	return false;
}

/**
 * A person's tab opened the project, so drafts are for that tab now. Left open beside it, the hidden
 * editor would take some of them: the tab would go on showing the timeline from before, and its next
 * save would clash with theirs. So it finishes the draft it has, then closes. False when it still has one
 * after `waitMs`; true when it is closed, or never had the project.
 */
export async function handOverToTab({ projectId, workspace, waitMs }: { projectId: string; workspace: string; waitMs: number }): Promise<boolean> {
	const session = state.session;
	if (session?.projectId !== projectId) return true;
	const deadline = Date.now() + waitMs;
	let worked = false;
	while (state.session === session && (await draftUnderWay(workspace, projectId))) {
		if (Date.now() >= deadline) return false;
		worked = true;
		await sleep(100);
	}
	if (worked) await sleep(LAST_WRITES_MS);
	await stop(session);
	for (const rev of hiddenDraftsOf(projectId)) hiddenDraftDone(rev);
	return true;
}

/** The project the hidden editor has open, if any. */
export const hiddenEditorProject = () => state.session?.projectId;

/** Closes the hidden editor (tests, server shutdown). */
export async function closeHiddenEditor() {
	if (state.session) await stop(state.session);
}
