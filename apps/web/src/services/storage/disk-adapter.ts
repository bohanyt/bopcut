import { RemoteMediaFile } from "@/media/media-file";
import { recordMediaFileVersion } from "./media-file-version";
import { syncSaveHook } from "@/sync/save-hook";
import { claimKeepalive } from "@/utils/keepalive";
import { PROJECT_SAVE_CONFLICT } from "./save-conflict";
import type { SerializedProject, MediaAssetData, ProjectNavigation, DamagedProject, ProjectSummary, ProjectVersion, VersionKind } from "./types";

const base = "/api/storage/projects";
const projectUrl = (id: string) => `${base}/${encodeURIComponent(id)}`;
async function checked(response: Response): Promise<Response> {
	if (!response.ok)
		throw new Error(
			`Storage failed (${response.status}): ${await response.text()}`,
		);
	return response;
}

/** Reports an upload's bytes: those sent so far, and how many there are. */
export type UploadProgress = (sent: number, total: number) => void;

/**
 * A PUT of `body` that reports its bytes as they are sent (fetch cannot), answered as a Response. It
 * rejects like fetch when no answer comes. `signal` stops the sending; a body already sent whole is
 * stored by the server, so from then on its answer is waited for.
 */
export function putWithProgress(url: string, headers: Record<string, string>, body: Blob, onProgress: UploadProgress, signal?: AbortSignal): Promise<Response> {
	return new Promise((resolve, reject) => {
		signal?.throwIfAborted();
		const request = new XMLHttpRequest();
		const stop = () => request.abort();
		const keepOn = () => signal?.removeEventListener("abort", stop);
		signal?.addEventListener("abort", stop);
		request.upload.onload = request.onloadend = keepOn;
		request.open("PUT", url);
		for (const [name, value] of Object.entries(headers)) request.setRequestHeader(name, value);
		request.responseType = "blob";
		request.upload.onprogress = (event) => onProgress(event.loaded, event.lengthComputable ? event.total : body.size);
		request.onload = () => {
			const answer = new Headers();
			for (const line of request.getAllResponseHeaders().split(/\r?\n/)) {
				const at = line.indexOf(":");
				if (at > 0) answer.append(line.slice(0, at).trim(), line.slice(at + 1).trim());
			}
			const empty = [204, 205, 304].includes(request.status);
			resolve(new Response(empty ? null : request.response, { status: request.status, statusText: request.statusText, headers: answer }));
		};
		request.onerror = request.ontimeout = () => reject(new TypeError("Failed to fetch"));
		request.onabort = () => reject(signal?.reason ?? new TypeError("Failed to fetch"));
		request.send(body);
	});
}

/** Error of a project read or write that got no answer at all. */
export const SERVER_AWAY = "The editor's server does not answer";
/** The stored copies kept to send only a save's changes as the page closes (see DiskAdapter.changesSince). */
const KEPT_COPIES = 3;
export class ProjectSaveConflict extends Error {
	constructor(readonly diskRevision: string | null) {
		super(PROJECT_SAVE_CONFLICT);
	}
}

/**
 * Error of a live-sync save whose base the server no longer knows: the tab reads the stored timeline
 * again, with its unsaved edits back on top, and writes them after that. Not a conflict.
 */
export const SYNC_RELOAD = "The project is read again before this save";

/** Updated only on a successful write by the save session that owns it. */
export type ProjectSaveRevision = { value?: string };
const serverAway = () => {
	throw new Error(SERVER_AWAY);
};
/** As serverAway, but a request the caller stopped rejects as stopped. */
const serverAwayUnless = (signal?: AbortSignal) => (error: unknown) => {
	if (signal?.aborted) throw error;
	return serverAway();
};
/** A project as text without what the server keeps apart from it (the view, the thumbnail). */
const asStored = ({ navigation: _navigation, timelineViewState: _view, ...project }: SerializedProject): string =>
	JSON.stringify({ ...project, metadata: { ...project.metadata, thumbnail: undefined } });
/** Error of going back to a version that was deleted or made room for newer ones. */
export const VERSION_GONE = "This version is no longer kept";
const KEEP_VERSION_WAIT_MS = 15_000;
/** The person waits for this one. */
const STAGED_DRAFT_WAIT_MS = 10_000;

/** The stored projects' metadata and versions, without their timelines. */
/** The stored projects, and those whose file cannot be read. */
export async function fetchProjects(): Promise<{ projects: ProjectSummary[]; damaged: DamagedProject[] }> {
	const all: (ProjectSummary | { damaged: DamagedProject })[] = await (await checked(await fetch(base, { cache: "no-store" }))).json();
	return { projects: all.filter((each): each is ProjectSummary => !("damaged" in each)), damaged: all.flatMap((each) => ("damaged" in each ? [each.damaged] : [])) };
}

/** Puts a damaged project's latest earlier version in its place; false when it has none, or is not damaged. */
export async function repairProject(id: string): Promise<boolean> {
	return (await (await checked(await fetch(`${projectUrl(id)}/repair`, { method: "POST" }))).json()).repaired;
}

export class DiskAdapter {
	private revisions = new Map<string, string>();
	/**
	 * The text of the copy of each project last read or written here, with its revision: as the page
	 * closes, a save too big to outlive it sends only its changes since that copy. Text, so no edit can
	 * change it.
	 */
	private copies = new Map<string, { revision: string; text: string }>();
	/** Lists a save's changes (project-changes.ts): loaded with the first save, so a page that only lists projects never loads it. */
	private changes: ((baseText: string, value: SerializedProject) => string) | null = null;
	private changesLoad: Promise<void> | null = null;
	private loadedRevisions = new WeakMap<SerializedProject, string>();
	private writes = new Map<string, Promise<void>>();
	/**
	 * Projects this adapter saw exist and then saw gone (deleted here or in another tab): a write never
	 * creates them again. One that a later read finds is back (its project file was opened): it is written again.
	 */
	private gone = new Set<string>();
	async get(id: string): Promise<SerializedProject | null> {
		return (await this.read(id))?.value ?? null;
	}
	revisionOf(project: SerializedProject): string | undefined {
		return this.loadedRevisions.get(project);
	}
	/** Reads a project with the revision of that copy (the shared cache can move on meanwhile). */
	private async read(id: string): Promise<{ value: SerializedProject; revision: string } | null> {
		const wasGone = this.gone.has(id);
		const response = await fetch(projectUrl(id), { cache: "no-store" }).catch(serverAway);
		if (response.status === 404) {
			if (this.revisions.has(id)) this.gone.add(id);
			this.revisions.delete(id);
			this.copies.delete(id);
			return null;
		}
		await checked(response);
		// Only when it was gone before this read: a delete during the read stands.
		if (wasGone) this.gone.delete(id);
		const revision = response.headers.get("etag") ?? "new";
		this.revisions.set(id, revision);
		const text = await response.text();
		const value: SerializedProject = JSON.parse(text);
		if (value && typeof value === "object") this.loadedRevisions.set(value, revision);
		this.keepCopy(id, revision, text);
		return { value, revision };
	}
	async summaries(): Promise<ProjectSummary[]> {
		return (await fetchProjects()).projects;
	}
	async list(): Promise<string[]> {
		return (await this.summaries()).map((project) => project.metadata.id);
	}
	/** The earlier versions kept of a project, the latest first. */
	async versions(id: string, signal?: AbortSignal): Promise<ProjectVersion[]> {
		const response = await checked(await fetch(`${projectUrl(id)}/versions`, { cache: "no-store", signal }).catch(serverAwayUnless(signal)));
		return (await response.json()).versions;
	}
	/** Keeps the stored project as a version. A copy that takes long never holds up what it is kept for. */
	async keepVersion(id: string, value: { kind: VersionKind; label?: string }): Promise<{ version: ProjectVersion; made: boolean }> {
		const kept = await (await checked(await fetch(`${projectUrl(id)}/versions`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(value),
			signal: AbortSignal.timeout(KEEP_VERSION_WAIT_MS),
		}).catch(serverAway))).json();
		if (!kept?.version?.id) throw new Error("the server did not say which version it kept");
		return kept;
	}
	async openVersion(id: string, versionId: string): Promise<SerializedProject> {
		const response = await fetch(`${projectUrl(id)}/versions/${encodeURIComponent(versionId)}`, { method: "POST" }).catch(serverAway);
		if (response.status === 404) throw new Error(VERSION_GONE);
		return (await checked(response)).json();
	}
	/** The project as a version holds it, only to look at; null when that version is gone. */
	async readVersion(id: string, versionId: string): Promise<SerializedProject | null> {
		const response = await fetch(`${projectUrl(id)}/versions/${encodeURIComponent(versionId)}`, { cache: "no-store" }).catch(serverAway);
		return response.status === 404 ? null : (await checked(response)).json();
	}
	/** The project from before the draft that staged this note's edit, and the draft's changes; null when not kept (any more). */
	async stagedDraft(id: string, noteId: string): Promise<{ project: SerializedProject; changes: string } | null> {
		const response = await fetch(`${projectUrl(id)}/versions?staged=${encodeURIComponent(noteId)}`, { cache: "no-store", signal: AbortSignal.timeout(STAGED_DRAFT_WAIT_MS) }).catch(serverAway);
		return response.status === 404 ? null : (await checked(response)).json();
	}
	async deleteVersion(id: string, versionId: string): Promise<void> {
		const response = await fetch(`${projectUrl(id)}/versions/${encodeURIComponent(versionId)}`, { method: "DELETE" }).catch(serverAway);
		// Deleted already (in another tab): what was asked is so.
		if (response.status !== 404) await checked(response);
	}
	async saveNavigation(id: string, value: ProjectNavigation): Promise<void> {
		await this.queued(id, async () => {
			const body = JSON.stringify(value);
			// Also sent while the page closes: in a request that outlives it, when it fits beside the others.
			const release = claimKeepalive(body);
			try {
				await checked(await fetch(`${projectUrl(id)}/navigation`, {
					method: "PUT",
					keepalive: release !== null,
					headers: { "Content-Type": "application/json" },
					body,
				}).catch(serverAway));
			} finally {
				release?.();
			}
		});
	}
	async saveThumbnail(id: string, thumbnail: Blob): Promise<string> {
		const url = `${projectUrl(id)}/thumbnail`;
		const response = await checked(await fetch(url, {
			method: "PUT", body: thumbnail, signal: AbortSignal.timeout(10_000),
		}));
		const etag = response.headers.get("etag");
		return etag ? `${url}?v=${encodeURIComponent(etag)}` : url;
	}
	async set({
		key,
		value,
		saveRevision,
		keepalive = false,
	}: {
		key: string;
		value: SerializedProject;
		saveRevision?: ProjectSaveRevision;
		/** The page is closing: a write small enough is sent so that it outlives the page. */
		keepalive?: boolean;
	}): Promise<void> {
		// The live-sync base goes with the project as it was taken now, not as it is when an earlier write
		// of it is done: a change applied meanwhile is not in `value`, and the server would take it back.
		const sync = syncSaveHook()?.headers(key) ?? null;
		this.changesLoad ??= import("./project-changes").then((module) => { this.changes = module.projectChanges; }, (error) => {
			this.changesLoad = null;
			console.warn("Could not load the save's change list:", error);
		});
		await this.queued(key, () => this.writeProject({ key, value, saveRevision, keepalive, sync }));
	}
	/**
	 * Changes the stored project with `change`, applied to the copy on disk at the moment of the write:
	 * if another write lands in between, it is read again and changed again (never overwritten). Null
	 * when the project does not exist.
	 */
	async update(
		key: string,
		change: (value: SerializedProject) => SerializedProject | Promise<SerializedProject>,
	): Promise<SerializedProject | null> {
		let result: SerializedProject | null = null;
		await this.queued(key, async () => {
			for (let attempt = 0; attempt < 5; attempt++) {
				const current = await this.read(key);
				if (!current) return;
				const next = await change(current.value);
				if (next === current.value) {
					result = current.value;
					return;
				}
				// The revision of the copy that was changed, not the shared cache: another read may have moved
				// that on (to a newer copy, or to "gone"), and the write must not pass on its strength.
				const body = JSON.stringify(next);
				const response = await fetch(projectUrl(key), {
					method: "PUT",
					headers: { "Content-Type": "application/json", "If-Match": current.revision },
					body,
				});
				if (response.status === 409) continue;
				await checked(response);
				const revision = response.headers.get("etag") ?? "new";
				this.revisions.set(key, revision);
				this.loadedRevisions.set(next, revision);
				this.keepCopy(key, revision, body);
				result = next;
				return;
			}
			throw new Error("The project kept changing; try again");
		});
		return result;
	}
	/** Writes of one project run one after another, in call order. */
	private async queued(key: string, run: () => Promise<void>): Promise<void> {
		const previous = this.writes.get(key) ?? Promise.resolve();
		const current = previous.catch(() => undefined).then(run);
		this.writes.set(key, current);
		try {
			await current;
		} finally {
			if (this.writes.get(key) === current) this.writes.delete(key);
		}
	}
	private async writeProject({ key, value, saveRevision, keepalive, sync }: {
		key: string;
		value: SerializedProject;
		saveRevision?: ProjectSaveRevision;
		keepalive: boolean;
		/** Live-sync headers as of `value` (null: not synced). With them the server merges the save with other tabs' changes instead of refusing it. */
		sync: Record<string, string> | null;
	}): Promise<void> {
		if (this.gone.has(key)) throw new Error("The project was deleted; not saved");
		let expected = saveRevision?.value ?? this.revisions.get(key);
		if (!expected) {
			await this.get(key);
			expected = this.revisions.get(key) ?? "new";
		}
		const body = JSON.stringify(value);
		// No answer to an earlier write does not say it was not written: see `ownUnanswered`.
		const put = (version: string, release: (() => void) | null) =>
			fetch(projectUrl(key), {
				method: "PUT",
				headers: { "Content-Type": "application/json", "If-Match": version, ...sync },
				body,
				keepalive: release !== null,
			}).catch(serverAway);
		const write = async (version: string) => {
			let release = keepalive ? claimKeepalive(body) : null;
			// Too big to outlive the page: only its changes, when they fit (a live-synced save merges instead).
			// Their lister is loaded with the first save (in the editor, at once: its modules are there).
			const listChanges = keepalive && !release && !sync;
			if (listChanges) await this.changesLoad;
			const changes = listChanges ? this.changesSince(key, version, value) : null;
			const patch = changes === null ? null : claimKeepalive(changes);
			try {
				if (changes === null || !patch) return await put(version, release);
				release = patch;
				const response = await fetch(projectUrl(key), {
					method: "PATCH",
					headers: { "Content-Type": "application/json", "If-Match": version },
					body: changes,
					keepalive: true,
				}).catch(serverAway);
				if (response.status !== 409 || !response.headers.get("x-patch-conflict")) return response;
				// The changes did not fit the stored copy after all: the whole project, as before, and their room
				// goes back first.
				release();
				return await put(version, null);
			} finally {
				release?.();
			}
		};
		const send = async (version: string) => {
			try {
				return await write(version);
			} catch (error) {
				if (error instanceof Error && error.message === SERVER_AWAY) this.unanswered.set(key, body);
				throw error;
			}
		};
		let response = await send(expected);
		const own = response.status === 409 && !sync ? await this.ownUnanswered(key) : null;
		if (own) response = await send(own);
		if (response.status === 409 && sync && response.headers.get("x-sync-reload")) {
			syncSaveHook()?.reload(key);
			throw new Error(SYNC_RELOAD);
		}
		if (response.status === 409) {
			const diskRevision = response.headers.get("etag");
			if (!diskRevision && !(await this.get(key))) throw new Error("The project was deleted; not saved");
			throw new ProjectSaveConflict(diskRevision);
		}
		await checked(response);
		this.unanswered.delete(key);
		const revision = response.headers.get("etag") ?? "new";
		this.revisions.set(key, revision);
		if (saveRevision) saveRevision.value = revision;
		// A live-synced save is merged with other tabs' changes: the stored copy is not this one.
		if (sync) this.copies.delete(key);
		else this.keepCopy(key, revision, body);
		if (sync) syncSaveHook()?.saved(key, await response.text());
	}
	/** The last write of each project that got no answer (the connection went, the server stopped). */
	private unanswered = new Map<string, string>();
	/**
	 * The stored revision when it is this page's own write that got no answer: it was written after all, so
	 * the next save goes on from it instead of meeting it as a change made elsewhere. Null for any other copy.
	 */
	private async ownUnanswered(key: string): Promise<string | null> {
		const sent = this.unanswered.get(key);
		if (sent === undefined) return null;
		const shared = this.revisions.get(key);
		const stored = await this.read(key);
		if (stored && asStored(stored.value) === asStored(JSON.parse(sent) as SerializedProject)) return stored.revision;
		// Another's copy: what this page knew of the stored one stands.
		if (shared !== undefined) this.revisions.set(key, shared);
		return null;
	}
	private keepCopy(key: string, revision: string, text: string): void {
		this.copies.delete(key);
		this.copies.set(key, { revision, text });
		if (this.copies.size > KEPT_COPIES) this.copies.delete(this.copies.keys().next().value as string);
	}
	/**
	 * The changes from the stored copy `revision` of the project to `value`, as a PATCH body: its timeline
	 * as ops, the rest whole. Null when this adapter does not hold that copy, or cannot list changes yet.
	 */
	private changesSince(key: string, revision: string, value: SerializedProject): string | null {
		const copy = this.copies.get(key);
		if (copy?.revision !== revision || !this.changes) return null;
		try {
			return this.changes(copy.text, value);
		} catch (error) {
			console.warn("Could not list the changes of a save:", error);
			return null;
		}
	}
	async migrate(value: SerializedProject): Promise<boolean> {
		const response = await checked(
			await fetch(projectUrl(value.metadata.id), {
				method: "PUT",
				headers: { "Content-Type": "application/json", "X-Migration": "1" },
				body: JSON.stringify(value),
			}),
		);
		return !(await response.json()).skipped;
	}
	async migrationExists(id: string): Promise<boolean> {
		return (
			await (
				await checked(
					await fetch(`${projectUrl(id)}/migration`, { cache: "no-store" }),
				)
			).json()
		).exists;
	}
	async remove(id: string): Promise<void> {
		await checked(await fetch(projectUrl(id), { method: "DELETE" }));
		this.revisions.delete(id);
		this.copies.delete(id);
		this.gone.add(id);
	}
	async clear(): Promise<void> {
		for (const id of await this.list()) await this.remove(id);
	}
	async mediaList(id: string): Promise<MediaAssetData[]> {
		return (
			await checked(
				await fetch(`${projectUrl(id)}/media`, { cache: "no-store" }),
			)
		).json();
	}
	mediaUrl(id: string, mediaId: string): string {
		return `${projectUrl(id)}/media/${encodeURIComponent(mediaId)}`;
	}
	/** The ids of the media whose files are in the project's folder now. */
	async storedMediaIds(id: string, signal: AbortSignal): Promise<string[]> {
		const response = await checked(await fetch(`${projectUrl(id)}/media-files`, { cache: "no-store", signal }));
		const body = (await response.json()) as { ids?: unknown };
		// An answer without the list says nothing: it must never read as "every file is gone".
		if (!Array.isArray(body.ids)) throw new Error("The server did not list the media files");
		return body.ids.filter((mediaId): mediaId is string => typeof mediaId === "string");
	}
	async hasStoredMediaAsset(id: string, mediaId: string, signal: AbortSignal): Promise<boolean> {
		const response = await fetch(this.mediaUrl(id, mediaId), { method: "HEAD", cache: "no-store", signal });
		if (response.status === 404) return false;
		await checked(response);
		return true;
	}
	/**
	 * Undo of a removal: the server kept the file where it was and puts its metadata back, so nothing is
	 * uploaded. Returns the file's revision, or null when the server kept nothing for it (upload it then).
	 * Follow it with saveMediaMetadata.
	 */
	async restoreKeptMedia(id: string, metadata: MediaAssetData): Promise<string | null> {
		const response = await fetch(this.mediaUrl(id, metadata.id), {
			method: "PUT",
			headers: { "X-Media-Restore-Kept": "1" },
		});
		if (response.status === 409) return null;
		await checked(response);
		return response.headers.get("X-Media-Revision") ?? "";
	}
	async saveMedia(
		id: string,
		metadata: MediaAssetData,
		file: File,
		restore = false,
		/** Reports the file's bytes as they are sent (a long recording takes a while). */
		onUpload?: UploadProgress,
		/** Stops the upload (one with `onUpload`) while its bytes are sent: nothing of it is stored. */
		signal?: AbortSignal,
	): Promise<MediaAssetData> {
		const url = this.mediaUrl(id, metadata.id);
		const restoreHeaders: Record<string, string> = restore ? { "X-Media-Restore": "1" } : {};
		const minimal = {
			id: metadata.id,
			fileName: metadata.fileName,
			fileType: metadata.fileType,
		};
		const headers = {
			...restoreHeaders,
			"X-Media-Metadata": encodeURIComponent(JSON.stringify(minimal)),
		};
		const uploadFile = () => onUpload && typeof XMLHttpRequest !== "undefined"
			? putWithProgress(url, headers, file, onUpload, signal)
			: fetch(url, { method: "PUT", headers, body: file });
		let upload = await uploadFile();
		if (restore && upload.status === 409) upload = await uploadFile();
		await checked(upload);
		recordMediaFileVersion(file, upload.headers.get("X-Media-Revision"), url);
		return this.saveMediaMetadata(id, metadata, restore);
	}
	/** Stores the file project `from` has under the same media id: the server copies it. */
	async copyProjectFile(id: string, metadata: MediaAssetData, from: string): Promise<MediaAssetData> {
		const { fileName, fileType } = metadata;
		await checked(await fetch(this.mediaUrl(id, metadata.id), {
			method: "PUT",
			headers: { "X-Media-Metadata": encodeURIComponent(JSON.stringify({ id: metadata.id, fileName, fileType })), "X-Media-From-Project": from },
		}));
		return this.saveMediaMetadata(id, metadata);
	}
	/**
	 * Stores a file an agent named (`agentPath`): the server copies it, so its bytes never pass through the
	 * page. Refused when it is not the file that was read any more. Returns the project's own copy too.
	 */
	async copyAgentFile(id: string, metadata: MediaAssetData, file: RemoteMediaFile): Promise<{ stored: MediaAssetData; file: RemoteMediaFile }> {
		const url = this.mediaUrl(id, metadata.id);
		const { fileName, fileType } = metadata;
		const response = await checked(await fetch(url, {
			method: "PUT",
			headers: {
				"X-Media-Metadata": encodeURIComponent(JSON.stringify({ id: metadata.id, fileName, fileType })),
				"X-Media-Agent-File": encodeURIComponent(JSON.stringify({ path: file.agentPath, size: file.size, modified: file.modified })),
			},
		}));
		const revision = response.headers.get("X-Media-Revision");
		const { name, type, size, lastModified } = file;
		const copy = new RemoteMediaFile({ name, type, size, lastModified, url, ...(revision && { revision }) });
		return { stored: await this.saveMediaMetadata(id, metadata), file: copy };
	}
	/** Writes the metadata of media whose file is stored (saveMedia, restoreKeptMedia). */
	async saveMediaMetadata(id: string, metadata: MediaAssetData, restore = false): Promise<MediaAssetData> {
		const url = this.mediaUrl(id, metadata.id);
		const restoreHeaders: Record<string, string> = restore ? { "X-Media-Restore": "1" } : {};
		const response = await checked(
			await fetch(url, {
				method: "POST",
				headers: { "Content-Type": "application/json", ...restoreHeaders },
				body: JSON.stringify(metadata),
			}),
		);
		if (restore) {
			const { media } = await response.json();
			if (media) return media;
		}
		return { ...metadata, thumbnailUrl: response.headers.get("X-Media-Thumbnail") ?? metadata.thumbnailUrl };
	}
	/** The full version in the place of a light one (see server/full-version.ts); null when that is not there any more. */
	async takeFullVersion(id: string, mediaId: string, body: { url: string; path: string } & Record<string, unknown>): Promise<MediaAssetData | null> {
		const response = await fetch(`${this.mediaUrl(id, mediaId)}/full-version`, {
			method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
		});
		if (response.status === 409) return null;
		return (await (await checked(response)).json()).media;
	}
	/** Replaces the metadata of stored media (its file stays). */
	async updateMediaMetadata(id: string, metadata: MediaAssetData): Promise<void> {
		const { thumbnailUrl: _thumbnail, ...fields } = metadata;
		await checked(
			await fetch(this.mediaUrl(id, metadata.id), {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(fields),
			}),
		);
	}
	async removeMedia(id: string, mediaId: string, preserveForUndo = false): Promise<void> {
		await checked(
			await fetch(this.mediaUrl(id, mediaId), {
				method: "DELETE",
				...(preserveForUndo && { headers: { "X-Media-Preserve-For-Undo": "1" } }),
			}),
		);
	}
	async removeProjectMedia(id: string): Promise<void> {
		await checked(await fetch(`${projectUrl(id)}/media`, { method: "DELETE" }));
	}
}

export class DiskSoundsAdapter<T> {
	async get(_key: string): Promise<T | null> {
		return (
			await checked(await fetch("/api/storage/sounds", { cache: "no-store" }))
		).json();
	}
	async set({ value }: { key: string; value: T }): Promise<void> {
		await checked(
			await fetch("/api/storage/sounds", {
				method: "PUT",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(value),
			}),
		);
	}
	async migrate(value: T): Promise<void> {
		await checked(
			await fetch("/api/storage/sounds", {
				method: "PUT",
				headers: { "Content-Type": "application/json", "If-None-Match": "*" },
				body: JSON.stringify(value),
			}),
		);
	}
	async remove(_key: string): Promise<void> {
		await checked(await fetch("/api/storage/sounds", { method: "DELETE" }));
	}
}
