import { promises as fs } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { dataRoot, readJson } from "@/services/storage/server/files";
import { PROJECT_SAVE_CONFLICT } from "@/services/storage/save-conflict";
import { hiddenDraftDone, hiddenDraftsOf } from "./draft-claims";
import { hasDraftForEditor } from "./draft-queue";
import { draftResultFile, projectResultFile } from "./draft-store";
import { launchBrowser, type RunningBrowser } from "./hidden-browser";
import { hasWakeStream } from "./wake-server";

/**
 * The editor in a hidden browser, for drafts sent while no tab has their project open: it loads the
 * saved project, applies the draft as an open tab would (one Undo step, then a save) and is closed
 * once nothing waits for it. One at a time, on a browser profile of its own (the render browser may
 * be running).
 */

/** How long it stays open with no draft waiting, for the agent's next draft. */
export const HIDDEN_EDITOR_IDLE_MS = 60_000;
/**
 * How long its page may take to say it is there (it opens its stream once the project is loaded). A browser that shows
 * nothing by then has hung on its way, seen at the first start of a new profile: it is started once more.
 */
export const HIDDEN_EDITOR_START_MS = 75_000;
/** The longest it stays open. */
export const HIDDEN_EDITOR_MAX_MS = 15 * 60_000;
/**
 * How long a tab that opened the project waits for one answer while the hidden editor finishes its draft:
 * a moment at first, so the tab can say what it waits for, then longer each time it asks again.
 */
export const HAND_OVER_WAIT_MS = { first: 300, again: 10_000 };
/** After its result, a draft's last small writes (its media's marks) get this long before the hidden editor closes. */
const LAST_WRITES_MS = 400;

export type HiddenEditorState = "opened" | "running" | "busy";
type Session = { projectId: string; browser: RunningBrowser; idle?: ReturnType<typeof setTimeout>; cap: ReturnType<typeof setTimeout>; start?: ReturnType<typeof setTimeout> };

// Route modules can be separate copies: the open session is kept on the process.
const store = globalThis as typeof globalThis & { __bopcutHiddenEditor?: { session?: Session } };
const state = (store.__bopcutHiddenEditor ??= {});

/** Whether a draft of the project still waits, or its result is not saved yet. */
async function stillNeeded(workspace: string, projectId: string) {
	const read = (name: string) => readJson(path.join(workspace, name)).catch(() => null) as Promise<Record<string, unknown> | null>;
	if (await hasDraftForEditor(workspace, projectId)) return true;
	// The project's own latest result: a later draft of another project may be the latest one overall.
	const result = (await read(projectResultFile(projectId))) ?? (await read("draft-result.json"));
	return result?.projectId === projectId && result.applied === true && result.saved !== true;
}

function stop(session: Session) {
	clearTimeout(session.idle);
	clearTimeout(session.cap);
	clearTimeout(session.start);
	if (state.session === session) state.session = undefined;
	return session.browser.stop().catch(() => {});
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
export async function openHiddenEditor({ projectId, origin, workspace, launch = launchBrowser, profileRoot = dataRoot(),
	idleMs = HIDDEN_EDITOR_IDLE_MS, maxMs = HIDDEN_EDITOR_MAX_MS, startMs = HIDDEN_EDITOR_START_MS, isThere = hasWakeStream }: {
	projectId: string; origin: string; workspace: string;
	launch?: (url: string, profile: string) => RunningBrowser;
	profileRoot?: string; idleMs?: number; maxMs?: number; startMs?: number; isThere?: (projectId: string) => boolean;
}): Promise<HiddenEditorState> {
	const current = state.session;
	if (current?.projectId === projectId) {
		arm(current, workspace, idleMs);
		return "running";
	}
	if (current) {
		if (await stillNeeded(workspace, current.projectId)) return "busy";
		await stop(current);
	}
	// `as=agent`: it applies drafts beside whatever tab edits the project (one editor per project is for people's tabs).
	const url = new URL(`/editor/${encodeURIComponent(projectId)}?as=agent`, origin);
	const start = async (folder: string) => {
		const profile = path.join(profileRoot, folder);
		await fs.mkdir(profile, { recursive: true });
		return launch(url.href, profile);
	};
	const session: Session = { projectId, browser: await start(".draft-browser"), cap: setTimeout(() => void stop(session), maxMs) };
	state.session = session;
	const watch = (browser: RunningBrowser) => void browser.exited.then(() => {
		if (state.session !== session || session.browser !== browser) return;
		clearTimeout(session.idle);
		clearTimeout(session.cap);
		clearTimeout(session.start);
		state.session = undefined;
	});
	watch(session.browser);
	arm(session, workspace, idleMs);
	session.start = setTimeout(async () => {
		if (state.session !== session || isThere(projectId)) return;
		console.warn("[agent] The hidden editor did not load the project; starting it once more.");
		// Another profile and the plain address: whatever held the first one up is not met again.
		if (url.hostname === "localhost") url.hostname = "127.0.0.1";
		const hung = session.browser;
		try {
			const browser = await start(".draft-browser-2");
			session.browser = browser;
			watch(browser);
			// Closed while this one was starting.
			if (state.session !== session) await browser.stop();
		} catch (error) {
			console.error("[agent] Could not start the hidden editor once more:", error);
			await stop(session);
		}
		await hung.stop().catch(() => {});
	}, startMs);
	return "opened";
}

/** Whether the hidden editor is still applying or saving a draft it took for the project. */
async function draftUnderWay(workspace: string, projectId: string): Promise<boolean> {
	for (const rev of hiddenDraftsOf(projectId)) {
		const result = await (readJson(path.join(workspace, draftResultFile(rev))).catch(() => null) as Promise<Record<string, unknown> | null>);
		// Not saved yet is tried again there, except when the saved project changed meanwhile: that never lands.
		if (!result || (result.applied === true && result.saved !== true && result.saveError !== PROJECT_SAVE_CONFLICT)) return true;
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
