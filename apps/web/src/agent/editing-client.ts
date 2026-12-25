// One editor per project, the tab's side (the server's side: wake-server.ts `takeEditing`).
//
// Without live sync, two tabs that both edit a project write over each other. So one tab edits it: the
// first person's tab to open it. A later tab (another window, another device) is told by the server
// that the project is being edited elsewhere: it stops saving and doing agent work, and shows a dialog
// with **Edit here**. That asks the editing tab to save and let go, then loads the saved project again
// in this tab, which edits it from then on. Nothing is asked of the person up front.
//
// A tab is editable until the server has said who edits (a moment after the project opens): what is
// done in that moment in a tab that turns out not to edit is dropped, not saved over the other tab.
import type { EditorCore } from "@/core";
import { lastVisit, rememberVisit } from "@/project/last-visits";
import { useOpenTabs } from "./open-tabs";
import { onTabStream, onTabStreamMessage } from "./tab-stream";
import { toast } from "sonner";
import { getBrowserTranslator } from "@/i18n/browser";

export type EditingMode = "editor" | "viewer" | "agent";

/** How long the editing tab's pending save may take before it lets go anyway (the server waits a little longer). */
const RELEASE_SAVE_MS = 6000;

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** The stream id of this page's tab (set once its bridge starts). */
let ownTab: string | null = null;

/** The hidden editor that applies drafts while no tab is open: it never holds a project and is never held off. */
export const isAgentPage = () =>
	typeof window !== "undefined" && typeof window.location?.search === "string" &&
	new URLSearchParams(window.location.search).get("as") === "agent";

/** Whether this tab only shows its project (another tab edits it). */
export const isViewOnly = (): boolean => useOpenTabs.getState().viewOnly !== null;

const pageFetch: Fetch = (...args) => fetch(...args);
const post = ({ fetchImpl, body }: { fetchImpl: Fetch; body: Record<string, unknown> }) =>
	fetchImpl("/api/agent/editing", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

/**
 * Starts this tab's part: returns what the wake stream needs (`mode`, `onTabs`) and the stop.
 * `agentPage`: the page is the hidden editor.
 */
export function startEditingTab({ editor, streamTab, fetchImpl = pageFetch, agentPage = isAgentPage() }: {
	editor: EditorCore; streamTab: string; fetchImpl?: Fetch; agentPage?: boolean;
}) {
	ownTab = streamTab;
	const activeId = () => editor.project.getActiveOrNull()?.metadata.id ?? null;
	/** This tab only shows the project from now on: nothing of it is saved from here any more. */
	const showOnly = (projectId: string) => {
		if (editor.playback.getIsPlaying()) editor.playback.pause();
		editor.save.discardProject(projectId);
		useOpenTabs.setState({ viewOnly: projectId });
	};
	const heldBy = ({ projectId, editingTab }: { projectId: string; editingTab: unknown }) => {
		if (agentPage || typeof editingTab !== "string" || editingTab === streamTab) return;
		if (activeId() === projectId && useOpenTabs.getState().viewOnly !== projectId) showOnly(projectId);
	};

	/**
	 * Asks who edits the project. A hidden editor that has it finishes its draft first and closes: then
	 * the saved project is newer than the one this tab read, and it is read again.
	 */
	const ask = async (id: string): Promise<void> => {
		const working = `agent-working:${id}`, left = lastVisit(id);
		try {
			for (let again = false; ; again = true) {
				const had = editor.save.storedCopy(id);
				const res = await fetchImpl(`/api/agent/editing?projectId=${encodeURIComponent(id)}${again ? "&again=1" : ""}`);
				const body = (res.ok ? await res.json() : null) as { editor?: unknown; agentWorking?: unknown; revision?: unknown } | null;
				heldBy({ projectId: id, editingTab: body?.editor });
				if (activeId() !== id) return;
				if (body?.agentWorking === true) {
					toast.loading(getBrowserTranslator()("agentToast.finishing"), { id: working, duration: Number.POSITIVE_INFINITY });
					continue;
				}
				if (had && typeof body?.revision === "string") await editor.save.readAgain({ had, revision: body.revision });
				// Another project was opened while this one was read again: what changed in it is told the next time.
				if (activeId() !== id) return;
				// A tab that only shows the project says nothing: the one that edits it, or this one after **Edit here**, does.
				if (isViewOnly()) return;
				rememberVisit(id);
				// Only someone who had it open before has something to catch up on.
				if (left !== null) void import("./while-away").then(({ showWhileAway }) => showWhileAway({ editor, projectId: id, left }))
					.catch((error) => console.warn("What changed since the last visit could not be shown:", error));
				return;
			}
		} catch (error) {
			console.warn("Could not ask who edits the project:", error);
		} finally {
			toast.dismiss(working);
		}
	};

	/** The project whose editing tab was asked for as it opened. */
	let asked: string | null = null;
	const onProject = () => {
		const id = activeId();
		const viewOnly = useOpenTabs.getState().viewOnly;
		// Another project (or none) is open: it starts as editable, and the server says if it is not.
		if (viewOnly && viewOnly !== id) useOpenTabs.setState({ viewOnly: null });
		if (id === asked) return;
		asked = id;
		if (!id || agentPage) return;
		// The stream says who edits a moment after the project opens; this says it at once, so the dialog
		// is there before the person starts editing.
		void ask(id);
	};
	const offProject = editor.project.subscribe(onProject);
	onProject();

	/**
	 * Another tab pressed **Edit here**: what is unsaved is written, then this tab only shows the project. When it
	 * cannot be written (the disk is full, a conflict waits for an answer), this tab keeps the project and its edits
	 * and says so, unless the person there chose to go on without them (`force`).
	 */
	const release = async (projectId: string, { force }: { force: boolean }) => {
		if (useOpenTabs.getState().viewOnly !== projectId) {
			try {
				if (activeId() === projectId) {
					const take = editor.voiceOver.finishForNavigation();
					if (take) await take;
				}
				// Twice: an edit made while the first write ran is written too.
				for (let round = 0; round < 2 && editor.save.hasUnsavedChangesOf(projectId); round++) {
					await editor.save.settleProject(projectId, { timeoutMs: RELEASE_SAVE_MS / 2 });
				}
			} catch (error) {
				console.error("Could not save before another tab took over editing:", error);
			}
			if (!force && editor.save.hasUnsavedChangesOf(projectId)) {
				await post({ fetchImpl, body: { action: "released", projectId, tab: streamTab, saved: false } }).catch(() => {});
				return;
			}
			if (activeId() === projectId) showOnly(projectId);
		}
		await post({ fetchImpl, body: { action: "released", projectId, tab: streamTab } }).catch(() => {});
	};
	// While the stream was gone (a phone put the tab aside) the project counted as closed, so a draft may
	// have been applied without this tab.
	let lost: string | null = null;
	const offReconnect = agentPage ? () => {} : onTabStream((stream) => {
		const id = activeId();
		if (!stream) lost = id;
		else if (lost !== null && lost === stream.projectId && lost === id) {
			lost = null;
			void ask(id);
		}
	});
	const offStream = agentPage ? () => {} : onTabStreamMessage((projectId, event, data) => {
		if (event === "release") void release(projectId, { force: (data as { force?: unknown } | null)?.force === true });
	});

	return {
		mode: {
			get: (): EditingMode => agentPage ? "agent" : isViewOnly() ? "viewer" : "editor",
			subscribe: (listener: () => void) => useOpenTabs.subscribe((state, before) => {
				if (state.viewOnly !== before.viewOnly) listener();
			}),
		},
		onTabs: (count: number, editingTab?: string | null) => {
			useOpenTabs.setState({ count });
			const id = activeId();
			if (id) heldBy({ projectId: id, editingTab });
		},
		stop: () => {
			offProject();
			offStream();
			offReconnect();
			if (ownTab === streamTab) ownTab = null;
		},
	};
}

/**
 * **Edit here**: the tab that edits the project saves and lets go, then this page loads the saved
 * project again and edits it. "unreachable" when the editor's server could not be asked, and "unsaved" when
 * that tab has edits it cannot save: nothing changed then, and `force` goes on without those edits.
 */
export async function editHere({ projectId, force = false, fetchImpl = pageFetch, reload = () => window.location.reload() }: {
	projectId: string; force?: boolean; fetchImpl?: Fetch; reload?: () => void;
}): Promise<"taken" | "unsaved" | "unreachable"> {
	if (!ownTab) return "unreachable";
	try {
		const res = await post({ fetchImpl, body: { action: "take", projectId, tab: ownTab, ...(force && { force }) } });
		if (!res.ok) return "unreachable";
		if ((await res.json().catch(() => null) as { unsaved?: unknown } | null)?.unsaved === true) return "unsaved";
	} catch {
		return "unreachable";
	}
	reload();
	return "taken";
}
