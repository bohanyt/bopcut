import { useRef, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { getBrowserTranslator } from "@/i18n/browser";
import { localizeErrorDetail } from "@/i18n/error-details";
import type { ProjectMode, TProjectMetadata, TProjectSortKey, TProjectSortOption } from "@/project/types";
import { projectListStorage } from "@/services/storage/project-summaries";
import type { DamagedProject } from "@/services/storage/types";
import { nameOrder } from "@/utils/string";

/** How long the list waits for the archived IDs before it shows every project (as when they fail). */
const ARCHIVED_READ_MS = 10_000;

/**
 * The saved projects as the project list shows them. The home page reads and archives them without
 * loading the editor; the editor's ProjectManager keeps the list current (a project created, renamed,
 * duplicated or deleted, a new thumbnail), so it is right when the person comes back to it.
 */
export class ProjectList {
	private projects: TProjectMetadata[] = [];
	/** Projects hidden from the list. Kept apart from their metadata, which their saves write. */
	private archivedIds: ReadonlySet<string> = new Set();
	/** Projects whose file cannot be read. */
	private damaged: DamagedProject[] = [];
	private error: string | null = null;
	private listed = false;
	private listeners = new Set<() => void>();
	/** The read running now: a second load waits for it instead of reading again. */
	private reading: Promise<void> | null = null;
	/** The read a `refresh` starts once the one running now is done. */
	private again: Promise<void> | null = null;
	/** Reads started so far, and the number of the latest started one that kept the archived IDs it read. */
	private readsStarted = 0;
	private newestKept = 0;
	/**
	 * The changes made here while that read runs (a closed project's last save, an archive). They are
	 * applied again over what it read, which can be from before them.
	 */
	private changesDuringRead: (() => void)[] | null = null;
	/** The archived IDs an archive or restore answered last while that read runs. */
	private archivedAnsweredDuringRead: ReadonlySet<string> | null = null;
	/** Bumped by `reset`: a read from before it changes nothing. */
	private generation = 0;

	/** Reads the list from disk. A failure keeps what is shown and says why (`getError`). */
	load(): Promise<void> {
		return this.start(false);
	}

	/**
	 * Reads the list again as it is now (#1164): after the read running now, if any, which can be from
	 * before a change made elsewhere; calls while that one runs share the next read. Archived IDs it
	 * cannot read keep the ones known, so a failure does not show every archived project.
	 */
	refresh(): Promise<void> {
		if (!this.reading) return this.start(true);
		if (!this.again) {
			const generation = this.generation;
			const again: Promise<void> = this.reading.then(() => {
				if (this.again === again) this.again = null;
				if (generation === this.generation) return this.start(true);
			});
			this.again = again;
		}
		return this.again;
	}

	private start(keepArchived: boolean): Promise<void> {
		if (!this.reading) {
			const reading = this.read(keepArchived).finally(() => {
				if (this.reading === reading) this.reading = null;
			});
			this.reading = reading;
		}
		return this.reading;
	}

	private async read(keepArchived: boolean): Promise<void> {
		const generation = this.generation;
		const number = ++this.readsStarted;
		const changes: (() => void)[] = [];
		this.changesDuringRead = changes;
		this.archivedAnsweredDuringRead = null;
		try {
			const [projects, archived] = await Promise.all([
				projectListStorage.loadProjectSummaries(),
				// Without the list, an archive answered during this read stands in for it. Else a refresh keeps
				// the IDs it knew (as if it had not read them); a load hides none, so every other project shows
				// and nothing is hidden by mistake (older known IDs could hide a project restored elsewhere).
				withDeadline(projectListStorage.loadArchivedProjectIds(), ARCHIVED_READ_MS).catch((error) => {
					console.error("Failed to load archived projects:", error);
					return null;
				}),
			]);
			if (generation !== this.generation) return;
			this.projects = projects;
			this.damaged = projectListStorage.damagedProjects();
			this.archivedIds = archived ? new Set(archived) : this.archivedAnsweredDuringRead ?? (keepArchived ? this.archivedIds : new Set());
			this.error = null;
			// Only a read that has the archived IDs is newer than an archive's answer.
			if (archived) this.newestKept = Math.max(this.newestKept, number);
			for (const change of changes) change();
		} catch (error) {
			if (generation !== this.generation) return;
			console.error("Failed to load projects:", error);
			// Shown instead of the empty library: the projects are still on disk.
			this.error = error instanceof Error ? error.message : String(error);
		} finally {
			if (this.changesDuringRead === changes) {
				this.changesDuringRead = null;
				this.archivedAnsweredDuringRead = null;
			}
		}
		this.listed = true;
		this.notify();
	}

	/** True once a read of the list has finished, also a failed one. */
	isListed(): boolean {
		return this.listed;
	}

	/** Why the list could not be read, until a later read succeeds. */
	getError(): string | null {
		return this.error;
	}

	getProjects(): TProjectMetadata[] {
		return this.projects;
	}

	getDamaged(): DamagedProject[] {
		return this.damaged;
	}

	/** Goes on with a damaged project from its latest earlier version. */
	async repair({ id }: { id: string }): Promise<boolean> {
		try {
			const repaired = await projectListStorage.repairProject(id);
			await this.refresh();
			return repaired;
		} catch (error) {
			console.error("Failed to repair a project:", error);
			toast.error(getBrowserTranslator()("projects.repairFailed"), {
				description: error instanceof Error ? localizeErrorDetail(error.message, getBrowserTranslator()) : undefined,
			});
			return false;
		}
	}

	/** Puts a project's metadata in the list, new or in place of its entry (ProjectManager, after a write). */
	putProject(metadata: TProjectMetadata): void {
		if (this.projects.find(({ id }) => id === metadata.id) === metadata) return;
		this.change(() => {
			const index = this.projects.findIndex(({ id }) => id === metadata.id);
			if (this.projects[index] === metadata) return;
			// The project's own metadata does not say whether it has a 3D scene: the list's last read does.
			const entry = this.projects[index]?.has3dScene && !metadata.has3dScene ? { ...metadata, has3dScene: true as const } : metadata;
			this.projects = index === -1 ? [entry, ...this.projects] : this.projects.with(index, entry);
		});
	}

	/**
	 * Gives a project its new thumbnail, and nothing else of `metadata` (taken when the frame was drawn,
	 * it can be older than the list's entry). A project not in the list yet comes in with `metadata`;
	 * over a read that does not have it, it stays out (deleted elsewhere).
	 */
	putThumbnail(metadata: TProjectMetadata, thumbnail: string): void {
		const put = (orAdd: boolean) => () => {
			const index = this.projects.findIndex(({ id }) => id === metadata.id);
			if (index !== -1) this.projects = this.projects.with(index, { ...this.projects[index], thumbnail });
			else if (orAdd) this.projects = [{ ...metadata, thumbnail }, ...this.projects];
		};
		this.change(put(true), put(false));
	}

	/** Takes deleted projects out of the list, and out of the archived ones. */
	removeProjects(ids: ReadonlySet<string>): void {
		if (ids.size === 0) return;
		this.change(() => {
			this.projects = this.projects.filter((project) => !ids.has(project.id));
			if ([...ids].some((id) => this.archivedIds.has(id))) {
				this.archivedIds = new Set([...this.archivedIds].filter((id) => !ids.has(id)));
			}
		});
	}

	isArchived({ id }: { id: string }): boolean {
		return this.archivedIds.has(id);
	}

	getArchivedCount(): number {
		return this.projects.filter(({ id }) => this.archivedIds.has(id)).length;
	}

	/** Hides projects from the list, or brings them back; nothing of the projects themselves changes. */
	async setArchived({ ids, archived }: { ids: string[]; archived: boolean }): Promise<boolean> {
		const generation = this.generation;
		const asked = this.readsStarted;
		try {
			const archivedIds = new Set(await projectListStorage.setProjectsArchived({ ids, archived }));
			if (generation !== this.generation) return true;
			if (this.changesDuringRead) this.archivedAnsweredDuringRead = archivedIds;
			// Over a read: only what this change did to its projects. The read can have newer archives of
			// other projects (another tab), which the full answer from before it would undo; so can a read
			// kept since this was asked (#1164).
			const own = () => {
				const next = new Set(this.archivedIds);
				for (const id of ids) {
					if (archivedIds.has(id)) next.add(id);
					else next.delete(id);
				}
				this.archivedIds = next;
			};
			this.change(this.newestKept > asked ? own : () => { this.archivedIds = archivedIds; }, own);
			return true;
		} catch (error) {
			console.error("Failed to change archived projects:", error);
			toast.error(getBrowserTranslator()(archived ? "projects.archiveFailed" : "projects.restoreFailed"), {
				description: error instanceof Error ? localizeErrorDetail(error.message, getBrowserTranslator()) : undefined,
			});
			return false;
		}
	}

	getFilteredAndSorted({
		searchQuery,
		sortOption,
		archived = false,
		mode = "all",
	}: {
		searchQuery: string;
		sortOption: TProjectSortOption;
		/** The archived projects instead of the others. */
		archived?: boolean;
		/** Only the projects of this mode. */
		mode?: "all" | ProjectMode;
	}): TProjectMetadata[] {
		const filteredProjects = this.projects.filter((project) =>
			this.archivedIds.has(project.id) === archived &&
			(mode === "all" || project.mode === mode) &&
			project.name.toLowerCase().includes(searchQuery.toLowerCase()),
		);

		const [key, order] = sortOption.split("-") as [
			TProjectSortKey,
			"asc" | "desc",
		];

		return [...filteredProjects].sort((a, b) => {
			// Names as the Media bin sorts them ("Clip 2" before "Clip 10"); dates by time.
			if (key === "name") return (order === "asc" ? 1 : -1) * nameOrder.compare(a.name, b.name);
			const aValue = a[key];
			const bValue = b[key];

			if (order === "asc") {
				if (aValue < bValue) return -1;
				if (aValue > bValue) return 1;
				return 0;
			}
			if (aValue > bValue) return -1;
			if (aValue < bValue) return 1;
			return 0;
		});
	}

	subscribe = (listener: () => void): (() => void) => {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	};

	/** Tests: an empty list that was never read. */
	reset(): void {
		this.projects = [];
		this.damaged = [];
		this.archivedIds = new Set();
		this.error = null;
		this.listed = false;
		this.reading = null;
		this.again = null;
		this.changesDuringRead = null;
		this.archivedAnsweredDuringRead = null;
		this.generation++;
		this.notify();
	}

	/**
	 * Makes a change now, and again over the result of a read that is running (see `changesDuringRead`),
	 * as `replay` when that differs.
	 */
	private change(apply: () => void, replay: () => void = apply): void {
		apply();
		this.changesDuringRead?.push(replay);
		this.notify();
	}

	private notify(): void {
		for (const listener of this.listeners) listener();
	}
}

export const projectList = new ProjectList();

/** `work`, or a failure once `ms` have passed without an answer (the work itself goes on). */
function withDeadline<T>(work: Promise<T>, ms: number): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const late = new Promise<never>((_, reject) => {
		timer = setTimeout(() => reject(new Error(`No answer after ${ms / 1000} s`)), ms);
	});
	return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

const sameItems = (a: unknown, b: unknown): boolean =>
	Object.is(a, b) ||
	(Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, i) => Object.is(item, b[i])));

/** Reads the project list in a component, which renders again when `select`'s result changes. */
export function useProjectList<T>(select: (list: ProjectList) => T): T {
	const cache = useRef<{ value: T } | null>(null);
	const read = () => {
		const next = select(projectList);
		if (cache.current && sameItems(cache.current.value, next)) return cache.current.value;
		cache.current = { value: next };
		return next;
	};
	return useSyncExternalStore(projectList.subscribe, read, read);
}
