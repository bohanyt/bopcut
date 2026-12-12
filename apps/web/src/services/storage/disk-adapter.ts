import { recordMediaFileVersion } from "./media-file-version";
import { syncSaveHook } from "@/sync/save-hook";
import { claimKeepalive } from "@/utils/keepalive";
import type { SerializedProject, MediaAssetData, ProjectNavigation, ProjectSummary } from "./types";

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
 * rejects like fetch when no answer comes.
 */
export function putWithProgress(url: string, headers: Record<string, string>, body: Blob, onProgress: UploadProgress): Promise<Response> {
	return new Promise((resolve, reject) => {
		const request = new XMLHttpRequest();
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
		request.onerror = request.onabort = request.ontimeout = () => reject(new TypeError("Failed to fetch"));
		request.send(body);
	});
}

/** Error of a project read or write that got no answer at all. */
export const SERVER_AWAY = "The editor's server does not answer";
export const PROJECT_SAVE_CONFLICT = "Another tab changed the saved project";
export class ProjectSaveConflict extends Error {
	constructor(readonly diskRevision: string | null) {
		super(PROJECT_SAVE_CONFLICT);
	}
}

/** Updated only on a successful write by the save session that owns it. */
export type ProjectSaveRevision = { value?: string };
const serverAway = () => {
	throw new Error(SERVER_AWAY);
};

/** The stored projects' metadata and versions, without their timelines. */
export async function fetchProjectSummaries(): Promise<ProjectSummary[]> {
	return (await checked(await fetch(base, { cache: "no-store" }))).json();
}

export class DiskAdapter {
	private revisions = new Map<string, string>();
	private loadedRevisions = new WeakMap<SerializedProject, string>();
	private writes = new Map<string, Promise<void>>();
	/**
	 * Projects this adapter saw exist and then saw gone (deleted here or in another tab): a write never
	 * creates them again. Ids are never reused, so a new project is never in here.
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
		const response = await fetch(projectUrl(id), { cache: "no-store" }).catch(serverAway);
		if (response.status === 404) {
			if (this.revisions.has(id)) this.gone.add(id);
			this.revisions.delete(id);
			return null;
		}
		await checked(response);
		const revision = response.headers.get("etag") ?? "new";
		this.revisions.set(id, revision);
		const value: SerializedProject = await response.json();
		if (value && typeof value === "object") this.loadedRevisions.set(value, revision);
		return { value, revision };
	}
	summaries(): Promise<ProjectSummary[]> {
		return fetchProjectSummaries();
	}
	async list(): Promise<string[]> {
		return (await this.summaries()).map((project) => project.metadata.id);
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
				const response = await fetch(projectUrl(key), {
					method: "PUT",
					headers: { "Content-Type": "application/json", "If-Match": current.revision },
					body: JSON.stringify(next),
				});
				if (response.status === 409) continue;
				await checked(response);
				const revision = response.headers.get("etag") ?? "new";
				this.revisions.set(key, revision);
				this.loadedRevisions.set(next, revision);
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
		const write = async (version: string) => {
			const release = keepalive ? claimKeepalive(body) : null;
			try {
				return await fetch(projectUrl(key), {
					method: "PUT",
					headers: { "Content-Type": "application/json", "If-Match": version, ...sync },
					body,
					keepalive: release !== null,
				}).catch(serverAway);
			} finally {
				release?.();
			}
		};
		const response = await write(expected);
		if (response.status === 409 && sync && response.headers.get("x-sync-reload")) syncSaveHook()?.reload(key);
		if (response.status === 409) {
			const diskRevision = response.headers.get("etag");
			if (!diskRevision && !(await this.get(key))) throw new Error("The project was deleted; not saved");
			throw new ProjectSaveConflict(diskRevision);
		}
		await checked(response);
		const revision = response.headers.get("etag") ?? "new";
		this.revisions.set(key, revision);
		if (saveRevision) saveRevision.value = revision;
		if (sync) syncSaveHook()?.saved(key, await response.text());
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
			? putWithProgress(url, headers, file, onUpload)
			: fetch(url, { method: "PUT", headers, body: file });
		let upload = await uploadFile();
		if (restore && upload.status === 409) upload = await uploadFile();
		await checked(upload);
		recordMediaFileVersion(file, upload.headers.get("X-Media-Revision"), url);
		return this.saveMediaMetadata(id, metadata, restore);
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
