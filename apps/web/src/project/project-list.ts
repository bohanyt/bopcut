import { useRef, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { getBrowserTranslator } from "@/i18n/browser";
import { localizeErrorDetail } from "@/i18n/error-details";
import type { ProjectMode, TProjectMetadata, TProjectSortKey, TProjectSortOption } from "@/project/types";
import { projectListStorage } from "@/services/storage/project-summaries";

/**
 * The saved projects as the project list shows them. The home page reads and archives them without
 * loading the editor; the editor's ProjectManager keeps the list current (a project created, renamed,
 * duplicated or deleted, a new thumbnail), so it is right when the person comes back to it.
 */
export class ProjectList {
	private projects: TProjectMetadata[] = [];
	/** Projects hidden from the list. Kept apart from their metadata, which their saves write. */
	private archivedIds: ReadonlySet<string> = new Set();
	private error: string | null = null;
	private listed = false;
	private listeners = new Set<() => void>();

	/** Reads the list from disk. A failure keeps what is shown and says why (`getError`). */
	async load(): Promise<void> {
		try {
			const [projects, archived] = await Promise.all([
				projectListStorage.loadProjectSummaries(),
				// Without the list every project shows: nothing is hidden by mistake.
				projectListStorage.loadArchivedProjectIds().catch((error) => {
					console.error("Failed to load archived projects:", error);
					return [];
				}),
			]);
			this.projects = projects;
			this.archivedIds = new Set(archived);
			this.error = null;
		} catch (error) {
			console.error("Failed to load projects:", error);
			// Shown instead of the empty library: the projects are still on disk.
			this.error = error instanceof Error ? error.message : String(error);
		} finally {
			this.listed = true;
			this.notify();
		}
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

	/** Replaces the list's entries (ProjectManager, when a project's metadata changes). */
	setProjects(projects: TProjectMetadata[]): void {
		if (projects === this.projects) return;
		this.projects = projects;
		this.notify();
	}

	/** Takes deleted projects out of the list, and out of the archived ones. */
	removeProjects(ids: ReadonlySet<string>): void {
		if (ids.size === 0) return;
		this.projects = this.projects.filter((project) => !ids.has(project.id));
		if ([...ids].some((id) => this.archivedIds.has(id))) {
			this.archivedIds = new Set([...this.archivedIds].filter((id) => !ids.has(id)));
		}
		this.notify();
	}

	isArchived({ id }: { id: string }): boolean {
		return this.archivedIds.has(id);
	}

	getArchivedCount(): number {
		return this.projects.filter(({ id }) => this.archivedIds.has(id)).length;
	}

	/** Hides projects from the list, or brings them back; nothing of the projects themselves changes. */
	async setArchived({ ids, archived }: { ids: string[]; archived: boolean }): Promise<boolean> {
		try {
			this.archivedIds = new Set(await projectListStorage.setProjectsArchived({ ids, archived }));
			this.notify();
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
		this.archivedIds = new Set();
		this.error = null;
		this.listed = false;
		this.notify();
	}

	private notify(): void {
		for (const listener of this.listeners) listener();
	}
}

export const projectList = new ProjectList();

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
