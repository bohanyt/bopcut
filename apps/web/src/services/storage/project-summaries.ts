import { isProjectMode, type TProjectMetadata } from "@/project/types";
import { TICKS_PER_SECOND, roundMediaTime } from "@/wasm/ticks";
import { fetchProjects, repairProject } from "./disk-adapter";
import { CURRENT_PROJECT_VERSION } from "./migrations/version";
import type { DamagedProject, ProjectSummary } from "./types";

/**
 * The project list's reads and writes, kept apart from `storageService` so the home page lists
 * projects without loading the editor (its wasm, renderer and timeline code).
 */

/** Set once the projects of the browser's old storage are copied to disk (see `StorageService.ensureMigrations`). */
export const BROWSER_COPY_KEY = "bopencut:browser-storage-copied";
/**
 * The copy is done for this editor when every browser project is on disk ("1"), or when the ones left
 * can't be copied by this version (this value): a newer editor tries those again once.
 */
export const BROWSER_COPY_DONE_FOR_VERSION = `v${CURRENT_PROJECT_VERSION}`;

export function deserializeMetadata(metadata: ProjectSummary["metadata"], duration = metadata.duration): TProjectMetadata {
	const { mode, autoNamed, ...rest } = metadata;
	return {
		...rest,
		// A value this editor does not know is left out rather than guessed.
		...(isProjectMode(mode) && { mode }),
		...(autoNamed === true && { autoNamed }),
		duration: roundMediaTime({ time: duration ?? 0 }),
		createdAt: new Date(metadata.createdAt),
		updatedAt: new Date(metadata.updatedAt),
	};
}

export function deserializeSummary({ metadata, version }: ProjectSummary): TProjectMetadata {
	const duration = metadata.duration ?? 0;
	// Before version 23 metadata used seconds. Listing must work before that project is opened.
	return deserializeMetadata(metadata, version < 23 ? duration * TICKS_PER_SECOND : duration);
}

/** The databases where older versions kept projects and saved sounds in the browser. */
const BROWSER_DATABASES = ["video-editor-projects", "video-editor-saved-sounds"];

/**
 * Whether the browser may still hold projects of an older version to copy to disk. False once the
 * copy is done, and in a browser that never had them (a new phone, a new profile): then nothing of
 * the copy, which needs the editor's migrations and wasm, is loaded.
 */
export async function browserProjectsToCopy(): Promise<boolean> {
	if (typeof indexedDB === "undefined") return false;
	try {
		const done = localStorage.getItem(BROWSER_COPY_KEY);
		if (done === "1" || done === BROWSER_COPY_DONE_FOR_VERSION) return false;
	} catch {
		// Storage can be unavailable in some browser contexts: the copy checks the disk markers.
	}
	try {
		const names = new Set((await indexedDB.databases()).map(({ name }) => name));
		return BROWSER_DATABASES.some((name) => names.has(name));
	} catch {
		// The databases cannot be listed here: the copy looks for itself.
		return true;
	}
}

/** Copies the browser's old projects to disk before the first listing (see `browserProjectsToCopy`). */
async function copyBrowserProjects(): Promise<void> {
	if (!(await browserProjectsToCopy())) return;
	const { storageService } = await import("./service");
	await storageService.ensureMigrations();
}

let damaged: DamagedProject[] = [];

/** The stored projects, newest first. */
async function loadProjectSummaries(): Promise<TProjectMetadata[]> {
	await copyBrowserProjects();
	const stored = await fetchProjects();
	damaged = stored.damaged;
	return stored.projects.map(deserializeSummary)
		.sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
}

async function checked(response: Response): Promise<Response> {
	if (!response.ok) throw new Error(`Storage failed (${response.status}): ${await response.text()}`);
	return response;
}

/** IDs of the projects hidden from the project list; their files stay where they are. */
async function loadArchivedProjectIds(): Promise<string[]> {
	const response = await checked(await fetch("/api/storage/archived", { cache: "no-store" }));
	return (await response.json()).ids;
}

/** Archives or restores projects. Returns the archived IDs after the change. */
async function setProjectsArchived({ ids, archived }: { ids: string[]; archived: boolean }): Promise<string[]> {
	const response = await checked(await fetch("/api/storage/archived", {
		method: "PUT",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ ids, archived }),
	}));
	return (await response.json()).ids;
}

/** One object, so tests can replace a read or a write. */
export const projectListStorage = {
	loadProjectSummaries,
	/** The projects that the last read found and could not open. */
	damagedProjects: () => damaged,
	repairProject,
	loadArchivedProjectIds,
	setProjectsArchived,
};
