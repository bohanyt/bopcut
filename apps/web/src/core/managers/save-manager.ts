import { localizeErrorDetail } from "@/i18n/error-details";
import { getBrowserTranslator } from "@/i18n/browser";
import type { EditorCore } from "@/core";
import type { TProject } from "@/project/types";
import { ProjectSaveConflict, SERVER_AWAY, SYNC_RELOAD, type ProjectSaveRevision } from "@/services/storage/disk-adapter";
import { saysDiskFull } from "@/services/storage/disk-full";
import { isTimelineGestureActive, subscribeTimelineGestures } from "@/timeline/gesture-state";
import { isPageWorkActive, subscribePageWork } from "@/core/page-work";
import { toast } from "sonner";
import { createElement } from "react";
import { syncSaveHook } from "@/sync/save-hook";
import { useOpenTabs } from "@/agent/open-tabs";

type SaveManagerOptions = {
	debounceMs?: number;
	/** Waits before automatic retries of a failed save; after the last one a manual retry is offered. */
	retryDelaysMs?: number[];
	/** Wait between further retries while the server does not answer. */
	outageDelayMs?: number;
};

/** What a save session needs from its manager. */
type SaveHost = {
	debounceMs(): number;
	retryDelaysMs(): number[];
	outageDelayMs(): number;
	/** False once the manager is stopped (editor reset): nothing is written. */
	isRunning(): boolean;
	/** False while storage migrates, or live sync reads the project's stored timeline again: writes wait. */
	canWrite(session: SaveSession): boolean;
	/** The project of an open session as it is in the editor now, or null when it is not the editor's. */
	snapshotOf(session: SaveSession, content: boolean): TProject | null;
	/** Writes a project to storage: null on success, else the error. `keepalive`: the page is closing. */
	persist(project: TProject, saveRevision: ProjectSaveRevision, options?: { keepalive?: boolean }): Promise<string | ProjectSaveConflict | null>;
	persistNavigation(project: TProject): Promise<string | null>;
	changed(session: SaveSession): void;
	/** An edit was counted (see SaveManager.editsOf). */
	edited(session: SaveSession): void;
	/** A closed session has nothing left to write. */
	finished(session: SaveSession): void;
	discardConflict(session: SaveSession, canDiscard: () => boolean): Promise<void>;
};

/** See SaveManager.storedCopy. */
export type StoredCopy = { session: SaveSession; revision: string };

const errorToastId = (projectId: string) => `project-save-error:${projectId}`;

/**
 * The save state of one project while it is open in the editor, and after it is closed until all of
 * it is on disk. A session opens when a project is put in the editor and closes when another one
 * replaces it, or it is closed. Edits always count against the session open when they happen, so
 * nothing of one project is written as another, or reported as saved for another.
 *
 * Edits are numbered (`revision`): a write contains every edit up to the one current when it started.
 * When the session closes, the project as it is in the editor at that moment is kept (`snapshot`, by
 * reference, not copied) and written in the background, with retries if that fails. Switching
 * projects therefore never waits for a write, and never drops an edit.
 */
export class SaveSession {
	readonly projectId: string;
	/** The project manager's session this one belongs to (see ProjectManager.getSession). */
	readonly session: number;
	readonly name: string;
	/** Last successful write (at open: what storage holds). */
	savedAt: Date | null;
	/** Error of the last failed write, cleared by the next successful one. */
	lastError: string | null = null;
	readonly storageRevision: ProjectSaveRevision;
	private conflict: ProjectSaveConflict | null = null;
	private revision = 0;
	private savedRevision = 0;
	private contentRevision = 0;
	private savedContentRevision = 0;
	private navigationRevision = 0;
	/** The load that opened this session is still running: only forced edits count, nothing is written. */
	private loading: boolean;
	private closed = false;
	/** Discarded (project deleted, manager stopped): nothing more happens. */
	private detached = false;
	/** Writes wait (a delete of the project is running, see hold). */
	private held = false;
	private snapshot: TProject | null = null;
	private writing: Promise<void> | null = null;
	/** The project the write in progress writes, and the revision it covers. */
	private inFlight: { target: number; project: TProject } | null = null;
	/** Someone waits for the write after the one in progress: it starts right away. */
	private urgent = false;
	/** The page was left during the write in progress: the next one outlives the page too. */
	private leftDuringWrite = false;
	private timer: ReturnType<typeof setTimeout> | null = null;
	/** When the edits waiting for a write must be written by, however many more come (see MAX_SAVE_WAIT_MS). */
	private writeBy: number | null = null;
	private failures = 0;
	/** Resolved with the project as written by the first write that contains their revision (null: discarded). */
	private savedWaiters: { revision: number; resolve: (written: TProject | null) => void }[] = [];
	private failureWaiters = new Set<() => void>();

	constructor(
		private host: SaveHost,
		{ projectId, session, name, savedAt, loading, storageRevision }: { projectId: string; session: number; name: string; savedAt: Date | null; loading: boolean; storageRevision?: string },
	) {
		this.projectId = projectId;
		this.session = session;
		this.name = name;
		this.savedAt = savedAt;
		this.loading = loading;
		this.storageRevision = { value: storageRevision };
	}

	/** Some edit is not on disk yet (also while it is being written). */
	isDirty(): boolean {
		return this.revision > this.savedRevision;
	}

	/** As isDirty, for the timeline and settings only: not where the person looks (its own small record). */
	hasUnsavedContent(): boolean {
		return this.contentRevision > this.savedContentRevision;
	}

	isLoading(): boolean {
		return this.loading;
	}

	isClosed(): boolean {
		return this.closed;
	}

	/**
	 * Counts an edit and schedules a write; returns the edit's revision. While the session loads only
	 * forced edits count (opening a project notifies changes that are not edits). A closed session takes
	 * no edits.
	 */
	markDirty({ force = false, navigation = false }: { force?: boolean; navigation?: boolean } = {}): number {
		if (this.closed || this.detached || (this.loading && !force)) return this.revision;
		const wasDirty = this.isDirty();
		this.revision++;
		if (navigation) this.navigationRevision = this.revision;
		else this.contentRevision = this.revision;
		// Edits that keep coming (typing, a long run of changes) still go out within MAX_SAVE_WAIT_MS of the
		// first, also one made while a write runs (write() starts a new window when it takes its snapshot).
		this.writeBy ??= Date.now() + MAX_SAVE_WAIT_MS;
		this.host.edited(this);
		this.scheduleEdits();
		if (!wasDirty) this.host.changed(this);
		return this.revision;
	}

	/** The load that opened this session is done: forced edits made while it ran are written now. */
	markReady(): void {
		if (!this.loading) return;
		this.loading = false;
		if (this.isDirty()) this.schedule(0);
		this.host.changed(this);
	}

	/**
	 * Another project replaces this one (or it is closed): `snapshot` gives the project as it is in the
	 * editor now, taken only if something is unsaved. Call it before the editor's project changes.
	 */
	close(snapshot: (content: boolean) => TProject | null): void {
		if (this.closed) return;
		this.closed = true;
		this.loading = false;
		this.clearTimer();
		if (!this.isDirty()) {
			this.host.finished(this);
			return;
		}
		// The write in progress already has every edit: its project is the snapshot (nothing recomputed).
		this.snapshot = this.writing && this.inFlight?.target === this.revision
			? this.inFlight.project
			: snapshot(this.contentRevision > this.savedContentRevision);
		if (!this.snapshot) {
			this.lastError = "the project could not be read from the editor to save it";
			console.error(`Unsaved changes of ${this.name} could not be kept:`, this.lastError);
			for (const fail of [...this.failureWaiters]) fail();
			return;
		}
		if (!this.writing) void this.write();
	}

	/** Forgets everything unsaved (the project was deleted, or the editor reset). */
	discard(): void {
		if (this.detached) return;
		this.detached = true;
		this.closed = true;
		this.loading = false;
		this.snapshot = null;
		this.clearTimer();
		if (this.lastError) toast.dismiss(errorToastId(this.projectId));
		for (const waiter of this.savedWaiters.splice(0)) waiter.resolve(null);
		for (const fail of [...this.failureWaiters]) fail();
	}

	/**
	 * Resolves with the project as written by the first successful write that contains `revision`
	 * (whenever that is; it can hold later edits too, such as an undo). Null if the session is discarded,
	 * or if `revision` was already on disk when this was called (call it right after the edit). Aborting
	 * `signal` resolves null and drops the waiter.
	 */
	whenSaved(revision = this.revision, signal?: AbortSignal): Promise<TProject | null> {
		if (this.savedRevision >= revision || this.detached || signal?.aborted) return Promise.resolve(null);
		return new Promise((resolve) => {
			const onAbort = () => {
				this.savedWaiters = this.savedWaiters.filter((other) => other !== waiter);
				resolve(null);
			};
			const waiter = { revision, resolve: (written: TProject | null) => {
				signal?.removeEventListener("abort", onAbort);
				resolve(written);
			} };
			this.savedWaiters.push(waiter);
			signal?.addEventListener("abort", onAbort, { once: true });
		});
	}

	/** Stops writes (the project is being deleted); resolves once the write in progress, if any, is done. */
	hold(): Promise<void> {
		this.held = true;
		this.clearTimer();
		return this.writing ?? Promise.resolve();
	}

	/** Writes go on after hold (the delete failed). */
	release(): void {
		if (!this.held) return;
		this.held = false;
		if (this.isDirty()) this.scheduleEdits();
	}

	/**
	 * Writes now what is not on disk up to `revision`: true once it is, false when a write fails, saving
	 * is off, or `timeoutMs` passes (a write hangs, or the project is still loading).
	 */
	settle(revision = this.revision, { timeoutMs = 15000 }: { timeoutMs?: number } = {}): Promise<boolean> {
		if (this.savedRevision >= revision) return Promise.resolve(true);
		if (this.detached || this.conflict || !this.host.isRunning() || (this.closed && !this.snapshot)) return Promise.resolve(false);
		return new Promise((resolve) => {
			let done = false;
			// Removed again however this ends, so repeated settles on a hung write keep nothing behind.
			const waiter = { revision, resolve: (written: TProject | null) => finish(written !== null) };
			const finish = (saved: boolean) => {
				if (done) return;
				done = true;
				clearTimeout(timer);
				this.failureWaiters.delete(fail);
				const index = this.savedWaiters.indexOf(waiter);
				if (index !== -1) this.savedWaiters.splice(index, 1);
				resolve(saved);
			};
			const fail = () => finish(false);
			const timer = setTimeout(fail, timeoutMs);
			this.failureWaiters.add(fail);
			this.savedWaiters.push(waiter);
			this.writeNow();
		});
	}

	/**
	 * The page is being left: what is pending is written now, not after the delay, in a request that
	 * outlives the page when it is small enough. A write already running has to finish first, so the
	 * edits after it can still be lost. While saves fail, this attempt counts as one of the retries.
	 */
	leaving(): void {
		if (!this.isDirty()) return;
		this.clearTimer();
		// A write in flight has only the edits up to its start: the rest go right after it, not after the
		// delay, also in a request that outlives the page.
		if (this.writing) {
			this.urgent = true;
			this.leftDuringWrite = true;
			return;
		}
		void this.write({ keepalive: true });
	}

	/** Saves again now after failures (the error toast's Retry button). */
	retry(): void {
		this.failures = 0;
		this.writeNow();
	}

	/** The manager started again (after stop): what is pending is written. */
	resume(): void {
		if (this.isDirty()) this.scheduleEdits();
	}

	private writeNow(): void {
		this.clearTimer();
		if (this.writing) this.urgent = true;
		else void this.write();
	}

	/**
	 * A write after the edit delay, but no later than the edits waiting must go out (see markDirty). While
	 * a failed save waits for its retry, edits wait with it: the retry writes them, and the error toast's
	 * countdown stays true.
	 */
	private scheduleEdits(): void {
		if (this.failures > 0 && this.timer) return;
		const delayMs = this.host.debounceMs();
		this.schedule(this.writeBy === null ? delayMs : Math.max(0, Math.min(delayMs, this.writeBy - Date.now())));
	}

	private schedule(delayMs: number): void {
		if (this.writing || this.detached || this.loading || this.held || this.conflict || !this.host.isRunning()) return;
		this.clearTimer();
		this.timer = setTimeout(() => {
			this.timer = null;
			void this.write();
		}, delayMs);
	}

	private async write({ keepalive = false }: { keepalive?: boolean } = {}): Promise<void> {
		if (this.writing || this.detached || this.loading || this.held || this.conflict || !this.host.isRunning() || !this.isDirty()) return;
		if (!this.host.canWrite(this)) {
			this.writeBy = null;
			this.schedule(this.host.debounceMs());
			return;
		}
		this.writeBy = null;
		// A closed session takes no edits, so its snapshot holds every revision.
		const target = this.revision;
		const content = this.contentRevision;
		const saveContent = content > this.savedContentRevision;
		const saveNavigation = this.navigationRevision > this.savedRevision;
		const project = this.closed ? this.snapshot : this.host.snapshotOf(this, saveContent);
		if (!project) return;
		this.clearTimer();
		this.urgent = false;
		this.leftDuringWrite = false;
		this.inFlight = { target, project };
		const run = (async () => {
			let error: string | ProjectSaveConflict | null = null;
			if (saveContent) {
				error = await this.host.persist(project, this.storageRevision, { keepalive });
				if (error === null) {
					this.savedContentRevision = content;
					this.savedAt = new Date();
				}
			}
			// A newly opened scene can be part of the content edit. Commit content first, and
			// retry just the small record if navigation fails after the timeline was saved.
			if (error === null && saveNavigation && !this.detached) error = await this.host.persistNavigation(project);
			this.writing = null;
			this.inFlight = null;
			if (this.detached) return;
			let retryIn: number | null = null;
			if (error === null) {
				if (this.lastError) toast.dismiss(errorToastId(this.projectId));
				this.failures = 0;
				this.lastError = null;
				this.savedRevision = Math.max(this.savedRevision, target);
				const due = this.savedWaiters.filter((waiter) => waiter.revision <= this.savedRevision);
				this.savedWaiters = this.savedWaiters.filter((waiter) => waiter.revision > this.savedRevision);
				for (const waiter of due) waiter.resolve(project);
			} else if (error === SYNC_RELOAD) {
				// Live sync reads the stored timeline again and puts these edits back on top: they are written
				// once that is done (canWrite waits for it). Nothing failed, so nothing is shown.
				this.writeBy = null;
				retryIn = this.host.debounceMs();
			} else if (error instanceof ProjectSaveConflict) {
				const { diskRevision } = error;
				this.conflict = error;
				this.lastError = error.message;
				for (const fail of [...this.failureWaiters]) fail();
				const t = getBrowserTranslator();
				toast.error(t("storage.saveNamedFailed", { name: this.name }), {
					id: errorToastId(this.projectId),
					description: t("storage.conflict"),
					duration: Number.POSITIVE_INFINITY,
					dismissible: false,
					cancel: createElement("button", {
						type: "button",
						"data-button": true,
						"data-cancel": true,
						onClick: () => {
							const revision = this.revision;
							const canDiscard = () => !this.detached && !this.held &&
								this.conflict === error && this.revision === revision;
							if (!canDiscard()) return;
							void this.host.discardConflict(this, canDiscard).catch(() => {
								toast.error(t("storage.conflictReloadFailed", { name: this.name }));
							});
						},
					}, t("storage.discardConflict")),
					...(diskRevision && {
						action: {
							label: t("storage.overwriteSavedVersion"),
							onClick: (event) => {
								event.preventDefault();
								if (this.detached || this.conflict !== error) return;
								// Only replace the revision that caused the conflict. A later save conflicts again.
								this.storageRevision.value = diskRevision;
								this.conflict = null;
								this.retry();
							},
						},
					}),
				});
			} else {
				// Not on disk: stays dirty (readiness reports it) and is retried with backoff, whether or not
				// anything else changes. The backoff is the wait, not the edits' longest one.
				this.lastError = error;
				this.writeBy = null;
				const delays = this.host.retryDelaysMs();
				const last = this.failures >= delays.length;
				// The editor's server is away (an update, a restart): the project is saved when it is back, also
				// one switched away from meanwhile (its edits exist only in this page). So it is once a full disk
				// has room again.
				retryIn = delays[this.failures] ?? (error === SERVER_AWAY || saysDiskFull(error) ? this.host.outageDelayMs() : null);
				this.failures++;
				for (const fail of [...this.failureWaiters]) fail();
				const t = getBrowserTranslator();
				const what = this.closed ? t("storage.saveNamedFailed", { name: this.name }) : t("storage.saveFailed");
				const detail = localizeErrorDetail(error, t);
				toast.error(what, {
					id: errorToastId(this.projectId),
					description: retryIn === null
						? t("storage.notOnDisk", { error: detail })
						: t("storage.retryIn", { error: detail, seconds: Math.round(retryIn / 1000) }),
					duration: last || retryIn === null ? Number.POSITIVE_INFINITY : retryIn + 1000,
					...(last ? { action: { label: t("common.retry"), onClick: () => this.retry() } } : {}),
				});
			}
			if (this.closed && !this.isDirty()) {
				this.snapshot = null;
				this.host.finished(this);
			} else if (this.isDirty()) {
				// After a failure only the backoff retries (a waiting settle already got false).
				// Left during this write: the rest goes now, not after a timer a hidden page may never run.
				if (error === null && this.leftDuringWrite) void this.write({ keepalive: true });
				else if (error === null && this.urgent) this.schedule(0);
				else if (error === null) this.scheduleEdits();
				else if (retryIn !== null) this.schedule(retryIn);
			}
			this.host.changed(this);
		})();
		this.writing = run;
		this.host.changed(this);
		await run;
	}

	private clearTimer(): void {
		if (!this.timer) return;
		clearTimeout(this.timer);
		this.timer = null;
	}
}

/** The save delay while live sync shares this project with another open tab: they see the change sooner. */
export const SHARED_SAVE_DELAY_MS = 250;
/** The longest edits wait for a write while more keep coming (each one waits the delay again otherwise). */
export const MAX_SAVE_WAIT_MS = 5_000;

/**
 * How long autosave waits after an edit. Saves are what live sync hands to the other tabs, so while
 * another tab has the project open (and the project syncs) they go out sooner; alone, edits are
 * batched for the usual delay, so a single tab writes no more often than before.
 */
export function saveDelay({ base, syncing, tabs }: { base: number; syncing: boolean; tabs: number }): number {
	return syncing && tabs > 1 ? Math.min(base, SHARED_SAVE_DELAY_MS) : base;
}

/** What the header shows about the open project: hidden while there is none or it is still loading. */
export type SaveStatus = "hidden" | "saving" | "saved" | "failed";

/**
 * The status of a save session: failed while its last write failed (until one succeeds), saving while
 * an edit is not on disk yet, saved otherwise. It changes only where the session notifies.
 */
export function saveStatusOf(session: SaveSession | null): SaveStatus {
	if (!session || session.isLoading() || session.isClosed()) return "hidden";
	if (session.lastError !== null) return "failed";
	return session.isDirty() ? "saving" : "saved";
}

/**
 * Autosave. Every opened project gets its own SaveSession (see there); the manager routes edits to the
 * session of the project in the editor and keeps closed sessions until their last changes are on disk.
 */
export class SaveManager {
	private debounceMs: number;
	private retryDelaysMs: number[];
	private outageDelayMs: number;
	private running = false;
	private unsubscribeHandlers: Array<() => void> = [];
	private current: SaveSession | null = null;
	/** Closed sessions whose last changes are not on disk yet. */
	private closing = new Set<SaveSession>();
	/** Last known save state per project (also after its session closed). */
	private projects = new Map<string, { savedAt: Date | null; error: string | null }>();
	/** Edits counted per project, across its sessions (only grows). */
	private edits = new Map<string, number>();
	/** Registered while anything is unsaved or being edited: the browser asks before the page is left. */
	private unloadGuard: ((event: BeforeUnloadEvent) => void) | null = null;
	private listeners = new Set<() => void>();
	private host: SaveHost;

	constructor({
		editor,
		debounceMs = 800,
		retryDelaysMs = [1000, 2000, 4000, 8000, 16000],
		outageDelayMs = 30_000,
	}: {
		editor: EditorCore;
	} & SaveManagerOptions) {
		this.editor = editor;
		this.debounceMs = debounceMs;
		this.retryDelaysMs = retryDelaysMs;
		this.outageDelayMs = outageDelayMs;
		this.host = {
			debounceMs: () => {
				const projectId = this.editor.project.getActiveOrNull()?.metadata.id;
				const syncing = !!projectId && syncSaveHook()?.headers(projectId) != null;
				return saveDelay({ base: this.debounceMs, syncing, tabs: useOpenTabs.getState().count });
			},
			retryDelaysMs: () => this.retryDelaysMs,
			outageDelayMs: () => this.outageDelayMs,
			isRunning: () => this.running,
			canWrite: (session) => !this.editor.project.getMigrationState().isMigrating && !syncSaveHook()?.reloading?.(session.projectId),
			snapshotOf: (session, content) => {
				const project = this.editor.project;
				if (session !== this.current || project.getActiveOrNull()?.metadata.id !== session.projectId || project.getSession() !== session.session) {
					console.error(`Not saved: ${session.name} is no longer the project in the editor`);
					return null;
				}
				return content ? project.snapshotActive() : project.getActive();
			},
			persist: (project, saveRevision, options) => this.editor.project.persistProject(project, saveRevision, options),
			persistNavigation: (project) => this.editor.project.persistNavigation(project),
			changed: (session) => {
				this.projects.set(session.projectId, { savedAt: session.savedAt, error: session.lastError });
				this.notify();
			},
			edited: (session) => {
				this.edits.set(session.projectId, (this.edits.get(session.projectId) ?? 0) + 1);
			},
			finished: (session) => {
				if (this.closing.delete(session)) this.notify();
			},
			discardConflict: async (session, canDiscard) => {
				const id = session.projectId;
				const discard = () => {
					if (!canDiscard()) return false;
					session.discard();
					if (this.current === session) this.current = null;
					this.closing.delete(session);
					this.projects.delete(id);
					this.notify();
					return true;
				};
				if (this.current !== session) {
					discard();
					return;
				}
				await this.editor.project.loadProject({
					id,
					discardConflict: () => this.current === session && discard(),
				});
			},
		};
	}

	private editor: EditorCore;
	private applyingStored = false;

	/**
	 * Puts in a change the stored project already has (another tab's, through live sync, or the stored
	 * timeline read again): not this tab's edit, so its timeline is not written again for it. With other
	 * tabs' changes, this tab's own unsaved edits stay and still save with them; a stored timeline read
	 * again replaces the timeline, those edits too. Where the change moves the open scene, that small
	 * navigation record is still saved, as for any scene change.
	 */
	applyStored(change: () => void): void {
		const was = this.applyingStored;
		this.applyingStored = true;
		try {
			change();
		} finally {
			this.applyingStored = was;
		}
	}

	/** The copy on disk the open project was read from or last saved as, to say later whether it changed (see readAgain). */
	storedCopy(projectId: string): StoredCopy | null {
		const session = this.current;
		return session?.projectId === projectId && session.storageRevision.value ? { session, revision: session.storageRevision.value } : null;
	}

	/**
	 * The project on disk was `revision` after this tab had `had`: a draft was saved without this tab. It is
	 * read again when nothing happened here meanwhile (nor does now: a drag). Edits made here are kept
	 * instead: their save asks the person which copy to keep.
	 */
	async readAgain({ had, revision }: { had: StoredCopy; revision: string }): Promise<boolean> {
		const { session } = had;
		const untouched = () => this.current === session && !session.hasUnsavedContent() && session.lastError === null &&
			!this.editor.timeline.isPreviewActive() && !isTimelineGestureActive() &&
			// A timeline saved from here has a revision of its own (a saved view does not, and changes nothing).
			session.storageRevision.value === had.revision;
		// Moving the view while the project is read stops that read (as an edit would): it is read again.
		for (let attempt = 1; revision !== had.revision && untouched(); attempt++) {
			try {
				await this.host.discardConflict(session, untouched);
				return true;
			} catch (error) {
				if (attempt === 3) throw error;
			}
		}
		return false;
	}

	start(): void {
		if (this.running) return;
		this.running = true;
		let scenes = this.editor.scenes.getScenes();
		this.unsubscribeHandlers = [
			this.editor.scenes.subscribe(() => {
				const next = this.editor.scenes.getScenes();
				if (next === scenes) return;
				scenes = next;
				if (!this.applyingStored) this.markDirty();
			}),
			this.editor.timeline.subscribe(() => this.updateUnloadGuard()),
			subscribeTimelineGestures(() => this.updateUnloadGuard()),
			// An export or an import that runs is lost with the page as well.
			this.editor.project.subscribe(() => this.updateUnloadGuard()),
			subscribePageWork(() => this.updateUnloadGuard()),
			...(typeof window !== "undefined" && typeof window.addEventListener === "function" ? [(() => {
				// The page is going away without a prompt (bfcache, or nothing was unsaved when it was asked).
				const page = window;
				const left = () => this.leaving();
				page.addEventListener("pagehide", left);
				return () => page.removeEventListener("pagehide", left);
			})()] : []),
			...(typeof document !== "undefined" && typeof document.addEventListener === "function" ? [(() => {
				// Hidden (another app or tab, the screen off) comes before a phone drops the page, and the page
				// still runs then: a project too big for a request that outlives the page is written while it can.
				const view = document;
				const hidden = () => { if (view.visibilityState === "hidden") this.leaving(); };
				view.addEventListener("visibilitychange", hidden);
				return () => view.removeEventListener("visibilitychange", hidden);
			})()] : []),
		];
		this.current?.resume();
		for (const session of this.closing) session.resume();
	}

	/** Stops saving (editor reset): sessions are discarded, a write still running changes nothing. */
	stop(): void {
		for (const unsubscribe of this.unsubscribeHandlers) {
			unsubscribe();
		}
		this.unsubscribeHandlers = [];
		this.running = false;
		this.current?.discard();
		this.current = null;
		for (const session of this.closing) session.discard();
		this.closing.clear();
		// No listener is told: they would read the editor again while it goes away (EditorCore.reset).
		this.updateUnloadGuard();
	}

	/**
	 * Opens the save session of a project being put in the editor. The open session is closed first, so
	 * call this before the editor's project or scenes change (see closeCurrent).
	 */
	open({ projectId, session, name, savedAt, loading, storageRevision }: { projectId: string; session: number; name: string; savedAt: Date | null; loading: boolean; storageRevision?: string }): SaveSession {
		this.closeCurrent();
		const opened = new SaveSession(this.host, { projectId, session, name, savedAt, loading, storageRevision });
		this.current = opened;
		this.projects.set(projectId, { savedAt, error: null });
		this.notify();
		return opened;
	}

	/**
	 * Closes the open session: what is not saved is taken from the editor now and written in the
	 * background. Call it before the editor's project or scenes change.
	 */
	closeCurrent(): void {
		const closing = this.current;
		if (!closing) return;
		this.current = null;
		this.closing.add(closing);
		closing.close((content) => content ? this.editor.project.snapshotActive() : this.editor.project.getActiveOrNull());
		this.notify();
	}

	/** Forgets everything unsaved of a deleted project. */
	discardProject(projectId: string): void {
		for (const session of [...this.closing, this.current]) {
			if (session?.projectId !== projectId) continue;
			session.discard();
			this.closing.delete(session);
			if (session === this.current) this.current = null;
		}
		this.projects.delete(projectId);
		this.notify();
	}

	/**
	 * Holds the writes of a project that is about to be deleted, and waits (at most `timeoutMs`) for a
	 * write in progress: a write landing after the delete would bring the project back. True once
	 * nothing is being written; call releaseProject if the delete does not happen.
	 */
	async holdProject(projectId: string, { timeoutMs = 15000 }: { timeoutMs?: number } = {}): Promise<boolean> {
		const writes = Promise.all(this.sessionsOf(projectId).map((session) => session.hold()));
		let timer: ReturnType<typeof setTimeout> | undefined;
		const done = await Promise.race([
			writes.then(() => true),
			new Promise<boolean>((resolve) => {
				timer = setTimeout(() => resolve(false), timeoutMs);
			}),
		]);
		clearTimeout(timer);
		return done;
	}

	/** Lets the writes of a held project go on (its delete failed). */
	releaseProject(projectId: string): void {
		for (const session of this.sessionsOf(projectId)) session.release();
	}

	/**
	 * How many edits of a project were counted so far (only grows): a reader compares it before and
	 * after reading the project, to know whether what it read can be older than the editor's state.
	 */
	editsOf(projectId: string): number {
		return this.edits.get(projectId) ?? 0;
	}

	/**
	 * Writes everything of a project that is not on disk yet (its open session and closed ones), e.g.
	 * before it is read again. Null once it is all on disk, else why not.
	 */
	async settleProject(projectId: string, { timeoutMs = 15000 }: { timeoutMs?: number } = {}): Promise<string | null> {
		const sessions = this.sessionsOf(projectId).filter((session) => session.isDirty());
		const saved = await Promise.all(sessions.map((session) => session.settle(undefined, { timeoutMs })));
		const failed = sessions.find((_, i) => !saved[i]);
		if (!failed) return null;
		return failed.lastError ?? (this.running ? "the save did not finish in time" : "saving is off");
	}

	/** Something of this project (open or closed session) is not on disk yet. */
	hasUnsavedChangesOf(projectId: string): boolean {
		return this.sessionsOf(projectId).some((session) => session.isDirty());
	}

	/** Something of any project is not on disk yet (the page should not be left). */
	hasUnsavedChanges(): boolean {
		return !!this.current?.isDirty() || [...this.closing].some((session) => session.isDirty());
	}

	/** False after stop() until start(). */
	isRunning(): boolean {
		return this.running;
	}

	/** The session of the project in the editor, or null. */
	getCurrent(): SaveSession | null {
		return this.current;
	}

	markDirty({ force = false }: { force?: boolean } = {}): void {
		this.current?.markDirty({ force });
	}

	markNavigationDirty(): void {
		this.current?.markDirty({ navigation: true });
	}

	/** The page is being left: every session with unsaved changes writes them now (see SaveSession.leaving). */
	leaving(): void {
		if (!this.running) return;
		for (const session of [...this.closing, ...(this.current ? [this.current] : [])]) session.leaving();
	}

	/** Writes the open project now: true once it is on disk. */
	async flush(): Promise<boolean> {
		const session = this.current;
		if (!session) return false;
		return session.settle(session.markDirty({ force: true }));
	}

	/** Saves the open project again now after a failure. */
	retry(): void {
		this.current?.retry();
	}

	/** The open project has changes that are not on disk yet. */
	getIsDirty(): boolean {
		return !!this.current?.isDirty();
	}

	/** Last successful write of the project (the open one by default) to storage. */
	getLastSavedAt(projectId = this.current?.projectId): Date | null {
		return (projectId && this.projects.get(projectId)?.savedAt) || null;
	}

	/** Error of the project's last failed save, cleared by the next successful one. */
	getLastError(projectId = this.current?.projectId): string | null {
		return (projectId && this.projects.get(projectId)?.error) || null;
	}

	/** Notified when a write starts or ends and when changes become pending. */
	subscribe(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	/**
	 * Writes the open project's pending changes now: true once they are on disk, false when a write
	 * failed or `timeoutMs` passed.
	 */
	async settle({ timeoutMs = 15000 }: { timeoutMs?: number } = {}): Promise<boolean> {
		const session = this.current;
		if (!session) return true;
		return session.settle(undefined, { timeoutMs });
	}

	private sessionsOf(projectId: string): SaveSession[] {
		return [...this.closing, ...(this.current ? [this.current] : [])].filter((session) => session.projectId === projectId);
	}

	private notify(): void {
		this.updateUnloadGuard();
		for (const listener of this.listeners) listener();
	}

	/**
	 * Also covers a project closed a moment ago, after the editor page itself is gone, an export that runs
	 * and other work the page does (a file read, converted or saved for Media; see page-work): leaving
	 * would lose them.
	 */
	private updateUnloadGuard(): void {
		if (typeof window === "undefined" || typeof window.addEventListener !== "function") return;
		const needed = this.running && (
			this.hasUnsavedChanges() || this.editor.timeline.isPreviewActive() || isTimelineGestureActive() ||
			this.editor.project.getExportState().isExporting || isPageWorkActive()
		);
		if (needed && !this.unloadGuard) {
			this.unloadGuard = (event) => {
				// Written now, before the browser asks: once the person confirms, the page is gone.
				this.leaving();
				event.preventDefault();
				(event as unknown as { returnValue: string }).returnValue = "";
			};
			window.addEventListener("beforeunload", this.unloadGuard);
		} else if (!needed && this.unloadGuard) {
			window.removeEventListener("beforeunload", this.unloadGuard);
			this.unloadGuard = null;
		}
	}
}
