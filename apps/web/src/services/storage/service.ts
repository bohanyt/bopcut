import { getBrowserTranslator } from "@/i18n/browser";
import { completeProjectSettings } from "@/project/settings-defaults";
import type { ProjectMode, TProject, TProjectMetadata } from "@/project/types";
import { getProjectDurationFromScenes } from "@/timeline/scenes";
import type { TScene } from "@/timeline/types";
import type { MediaAsset, MediaLoadFailure } from "@/media/types";
import { isRemoteMediaFile, openSavedMedia, RemoteMediaFile, wholeMediaFile, type MediaFile } from "@/media/media-file";
import { scenesFromStored, scenesToStored } from "@/sync/stored-scenes";
export { normalizeBookmarks } from "@/sync/stored-scenes";
import { mediaFileVersion, recordMediaFileVersion } from "./media-file-version";
import { parseMediaThumbnailReference } from "./media-thumbnail-reference";
import { RemovedMediaGone } from "./removed-media-gone";
import { IndexedDBAdapter } from "./indexeddb-adapter";
import { OPFSAdapter } from "./opfs-adapter";
import { DiskAdapter, DiskSoundsAdapter, type UploadProgress } from "./disk-adapter";
import { toast } from "sonner";
import { audioTrackOf } from "@/media/audio-track";
import { type MediaBeats, parseMediaBeats } from "@/media/beats";
import { parseSourceWords } from "@/media/words";
import { isImportedFile } from "@/media/imported-file";
import { getProjectId } from "./migrations/transformers/utils";
import type { ProjectRecord } from "./migrations/transformers/types";
import { type StorageCapacityCheckResult, isStorageQuotaExceededError } from "./quota";
import type {
	ImportedFile,
	MediaAssetData,
	StorageConfig,
	SerializedProject,
	SerializedScene,
	ProjectNavigation,
	ProjectVersion,
	VersionKind,
} from "./types";
import type { SavedSoundsData, SavedSound, SoundEffect } from "@/sounds/types";
import { CURRENT_PROJECT_VERSION } from "@/services/storage/migrations";
import { MULTICAM_PROJECT_VERSION, storedVersion } from "@/services/storage/migrations/version";
import { migrateProject } from "./project-migration";
import { BROWSER_COPY_KEY, BROWSER_COPY_DONE_FOR_VERSION, deserializeMetadata, deserializeSummary } from "./project-summaries";
import { readMediaCredit } from "@/sounds/sound-credit";
import { type LightVersion, readLightVersion } from "@/media/light-version";

/** A stored media item's credit, as a field to spread: none when it has none or it is not one. */
const credited = (value: unknown) => {
	const credit = readMediaCredit(value);
	return credit ? { credit } : {};
};

/** A stored media item's light mark, as a field to spread: none when it has none or it is not one. */
const lightened = (value: unknown) => {
	const light = readLightVersion(value);
	return light ? { light } : {};
};

/** A count of audio tracks worth keeping: more than one. */
const trackCount = (count: unknown): count is number => typeof count === "number" && Number.isSafeInteger(count) && count > 1;
class ProjectVersionError extends Error {}

/** A copy that failed for a reason that can pass (the disk or the editor's server), tried again on the next load. */
class CopyRetry extends Error {
	constructor(readonly reason: unknown) {
		super(reason instanceof Error ? reason.message : String(reason));
	}
}

const retryable = <T>(work: Promise<T>): Promise<T> => work.catch((error) => {
	throw new CopyRetry(error);
});

function readProjectVersion(raw: unknown): number {
	const version = typeof raw === "string" && raw.trim() ? Number(raw) : raw;
	if (typeof version !== "number" || !Number.isInteger(version) || version < 0) {
		throw new ProjectVersionError("This project does not have a valid version. Open it with a compatible editor and save it again.");
	}
	if (version > MULTICAM_PROJECT_VERSION) {
		throw new ProjectVersionError("This project was made with a newer version of bopcut. Update bopcut to open it.");
	}
	return Math.min(version, CURRENT_PROJECT_VERSION);
}

class StorageService {
	private projectsAdapter = new DiskAdapter();
	private savedSoundsAdapter = new DiskSoundsAdapter<SavedSoundsData>();
	private config: StorageConfig;
	private migrationsPromise: Promise<void> | null = null;
	/**
	 * Media metadata lists by project, kept from the last full load and updated by this service's
	 * own saves and deletes, so reading one asset does not refetch the whole list (it can be tens of
	 * MB with thumbnails).
	 */
	private manifests = new Map<string, Map<string, MediaAssetData>>();
	private removedThumbnails = new WeakMap<MediaFile, Map<string, string | undefined>>();
	/** Manifests kept at once (the open project and the one before it); older ones are dropped. */
	private static readonly MANIFEST_LIMIT = 2;
	/**
	 * Metadata writes of one asset (`projectId/id`), run one after another: each reads the metadata the
	 * one before it wrote, so a promotion and a words write never undo each other.
	 */
	private metadataWrites = new Map<string, Promise<void>>();
	/** This tab's metadata writes while a list of the project is being fetched, to keep over that list. */
	private writtenDuringFetch = new Map<string, Map<string, MediaAssetData>>();
	private fetchesInFlight = new Map<string, number>();

	constructor() {
		this.config = {
			projectsDb: "video-editor-projects",
			mediaDb: "video-editor-media",
			savedSoundsDb: "video-editor-saved-sounds",
			version: 1,
		};
	}

	async ensureMigrations(): Promise<void> {
		this.migrationsPromise ??= this.migrateBrowserProjects();
		await this.migrationsPromise;
	}

	private async migrateBrowserProjects(): Promise<void> {
		if (typeof indexedDB === "undefined") return;
		try {
			const done = localStorage.getItem(BROWSER_COPY_KEY);
			if (done === "1" || done === BROWSER_COPY_DONE_FOR_VERSION) return;
		} catch {
			// Storage can be unavailable in some browser contexts. The disk markers still prevent copies.
		}
		const legacy = new IndexedDBAdapter<ProjectRecord>({ dbName: this.config.projectsDb, storeName: "projects", version: 1 });
		// `failed`: projects this version can't copy (a newer or damaged project, a missing media file); trying
		// again on every load would fail the same way. `retry`: the disk or the server failed, which can pass.
		let copied = 0, failed = 0, retry = 0;
		try {
			for (const source of await legacy.getAll({ existingOnly: true })) {
				const id = getProjectId({ project: source });
				if (!id) { failed++; continue; }
				try {
					if (await retryable(this.projectsAdapter.migrationExists(id))) continue;
					const version = source.version === undefined
						? (Array.isArray(source.scenes) && source.scenes.length ? 1 : 0)
						: readProjectVersion(source.version);
					const project = await migrateProject({ ...source, version }, id, version);
					const { mediaMetadataAdapter, mediaAssetsAdapter } = this.getProjectMediaAdapters({ projectId: id });
					for (const metadata of await mediaMetadataAdapter.getAll({ existingOnly: true })) {
						const file = await mediaAssetsAdapter.get(metadata.id);
						if (!file) throw new Error(`Media ${metadata.id} not found`);
						await retryable(this.projectsAdapter.saveMedia(id, { ...metadata, fileName: metadata.fileName ?? file.name, fileType: metadata.fileType ?? file.type }, file));
					}
					if (await retryable(this.projectsAdapter.migrate(project))) copied++;
				} catch (error) {
					if (error instanceof CopyRetry) retry++;
					else failed++;
					console.error("Project migration failed:", id, error instanceof CopyRetry ? error.reason : error);
				}
			}
		} catch (error) { retry++; console.error("Browser migration failed:", error); }
		let soundsFailed = false;
		try {
			const sounds = new IndexedDBAdapter<SavedSoundsData>({ dbName: this.config.savedSoundsDb, storeName: "saved-sounds", version: 1 });
			const data = await sounds.get("user-sounds", { existingOnly: true });
			if (data) await this.savedSoundsAdapter.migrate(data);
		} catch (error) {
			soundsFailed = true;
			console.error("Sound migration failed:", error);
			toast.error(getBrowserTranslator()("storage.soundCopyFailed"));
		}

		if (copied) toast.success(getBrowserTranslator()("storage.projectsCopied", { count: copied }));
		if (retry) toast.error(getBrowserTranslator()("storage.projectsCopyFailed", { count: retry }));
		if (failed) toast.error(getBrowserTranslator()("storage.projectsCannotCopy", { count: failed }));
		if (!retry && !soundsFailed) {
			try {
				localStorage.setItem(BROWSER_COPY_KEY, failed ? BROWSER_COPY_DONE_FOR_VERSION : "1");
			} catch {
				// The next page load can still check the disk markers.
			}
		}
	}

	private getProjectMediaAdapters({ projectId }: { projectId: string }) {
		const mediaMetadataAdapter = new IndexedDBAdapter<MediaAssetData>({
			dbName: `${this.config.mediaDb}-${projectId}`,
			storeName: "media-metadata",
			version: this.config.version,
		});

		const mediaAssetsAdapter = new OPFSAdapter(`media-files-${projectId}`);

		return { mediaMetadataAdapter, mediaAssetsAdapter };
	}

	async canStoreFile({
		size,
	}: {
		size: number;
	}): Promise<StorageCapacityCheckResult> {
		return { canStore: true, reason: "estimate-unavailable", availableBytes: null };
	}

	isQuotaExceededError({ error }: { error: unknown }): boolean {
		return isStorageQuotaExceededError({ error });
	}


	async saveProject({ project, includeView = false, saveRevision, keepalive = false }: {
		project: TProject;
		includeView?: boolean;
		saveRevision?: import("./disk-adapter").ProjectSaveRevision;
		/** The page is closing (see DiskAdapter.set). */
		keepalive?: boolean;
	}): Promise<void> {
		const duration =
			project.metadata.duration ??
			getProjectDurationFromScenes({ scenes: project.scenes });
		const serializedScenes: SerializedScene[] = scenesToStored(project.scenes);

		const serializedProject: SerializedProject = {
			metadata: {
				id: project.metadata.id,
				name: project.metadata.name,
				...(project.metadata.mode && { mode: project.metadata.mode }),
				...(project.metadata.autoNamed && { autoNamed: true as const }),
				thumbnail: project.metadata.thumbnail,
				duration,
				createdAt: project.metadata.createdAt.toISOString(),
				updatedAt: project.metadata.updatedAt.toISOString(),
			},
			scenes: serializedScenes,
			currentSceneId: project.currentSceneId,
			settings: project.settings,
			version: storedVersion(project.version, project.scenes),
			...(includeView && { timelineViewState: project.timelineViewState }),
		};

		await this.projectsAdapter.set({
			key: project.metadata.id,
			value: serializedProject,
			saveRevision,
			keepalive,
		});
	}

	async saveProjectNavigation({ id, navigation }: { id: string; navigation: ProjectNavigation }): Promise<void> {
		await this.projectsAdapter.saveNavigation(id, navigation);
	}

	async saveProjectThumbnail({ id, thumbnail }: { id: string; thumbnail: Blob }): Promise<string> {
		return this.projectsAdapter.saveThumbnail(id, thumbnail);
	}

	/**
	 * Renames a stored project on the copy that is on disk when it is written (a write in between is
	 * re-read, not overwritten). The new metadata, or null when the project does not exist.
	 */
	/** Sets or clears the mode of a stored project, on its copy as it is when written. */
	async setProjectMode({ id, mode }: { id: string; mode: ProjectMode | null }): Promise<TProjectMetadata | null> {
		const updated = await this.projectsAdapter.update(id, (stored) => {
			readProjectVersion(stored.version);
			const { mode: _previous, ...metadata } = stored.metadata;
			return { ...stored, metadata: { ...metadata, ...(mode && { mode }), updatedAt: new Date().toISOString() } };
		});
		if (!updated) return null;
		return deserializeSummary(updated);
	}

	async renameProject({ id, name }: { id: string; name: string }): Promise<TProjectMetadata | null> {
		const updated = await this.projectsAdapter.update(id, (stored) => {
			readProjectVersion(stored.version);
			// Named by the person now: its first media no longer names it.
			const { autoNamed: _named, ...metadata } = stored.metadata;
			return { ...stored, metadata: { ...metadata, name, updatedAt: new Date().toISOString() } };
		});
		if (!updated) return null;
		return deserializeSummary(updated);
	}

	async loadProject({
		id,
		readOnly = false,
	}: {
		id: string;
		readOnly?: boolean;
	}): Promise<{ project: TProject; storageRevision?: string } | null> {
		if (!readOnly) await this.ensureMigrations();
		let serializedProject = await this.projectsAdapter.get(id);
		if (!serializedProject) return null;

		if (
			typeof serializedProject !== "object" ||
			serializedProject === null ||
			typeof serializedProject.metadata !== "object" ||
			serializedProject.metadata === null
		) {
			console.warn(
				"[storage] Skipping malformed project entry (missing metadata):",
				{ id, entry: serializedProject },
			);
			return null;
		}
		let version = readProjectVersion(serializedProject.version);
		if (version < CURRENT_PROJECT_VERSION) {
			if (readOnly) throw new Error("This project needs migration. Open it in the editor once and retry.");
			// Validate and migrate the exact copy whose revision will be checked by the write.
			serializedProject = await this.projectsAdapter.update(id, (current) => {
				const currentVersion = readProjectVersion(current.version);
				return currentVersion < CURRENT_PROJECT_VERSION
					? migrateProject({ ...current, version: currentVersion }, id, currentVersion)
					: current;
			});
			if (!serializedProject) return null;
			version = readProjectVersion(serializedProject.version);
		}

		const scenes = scenesFromStored(serializedProject.scenes);

		const { metadata, navigation } = serializedProject;
		const validNavigation = navigation && scenes.some((scene) => scene.id === navigation.currentSceneId);
		const project: TProject = {
			metadata: deserializeMetadata(metadata, metadata.duration ?? getProjectDurationFromScenes({ scenes })),
			scenes,
			currentSceneId: validNavigation ? navigation.currentSceneId : serializedProject.currentSceneId || "",
			settings: completeProjectSettings(serializedProject.settings),
			version,
			timelineViewState: validNavigation ? navigation.timelineViewState : serializedProject.timelineViewState,
		};

		return { project, storageRevision: this.projectsAdapter.revisionOf(serializedProject) };
	}

	/** The earlier versions kept of a project, the latest first. */
	async listProjectVersions({ projectId, signal }: { projectId: string; signal?: AbortSignal }): Promise<ProjectVersion[]> {
		return this.projectsAdapter.versions(projectId, signal);
	}

	/** Keeps the project as it is stored now as an earlier version. */
	async keepProjectVersion({ projectId, kind, label }: { projectId: string; kind: VersionKind; label?: string }): Promise<{ version: ProjectVersion; made: boolean }> {
		return this.projectsAdapter.keepVersion(projectId, { kind, label });
	}

	async deleteProjectVersion({ projectId, versionId }: { projectId: string; versionId: string }): Promise<void> {
		await this.projectsAdapter.deleteVersion(projectId, versionId);
	}

	/**
	 * The timelines and settings an earlier version holds, brought to this editor's format. The server first
	 * puts back media the version uses that were removed less than a day ago.
	 */
	async loadProjectVersion({ projectId, versionId }: { projectId: string; versionId: string }): Promise<Pick<TProject, "scenes" | "settings" | "currentSceneId">> {
		const stored = await this.inThisFormat(projectId, await this.projectsAdapter.openVersion(projectId, versionId));
		// Media put back on the server are in its list again.
		this.forgetMediaManifest({ projectId });
		return { scenes: scenesFromStored(stored.scenes), settings: completeProjectSettings(stored.settings), currentSceneId: stored.currentSceneId || "" };
	}

	private async inThisFormat(projectId: string, stored: SerializedProject): Promise<SerializedProject> {
		const version = readProjectVersion(stored.version);
		return version < CURRENT_PROJECT_VERSION ? migrateProject({ ...stored, version }, projectId, version) : stored;
	}

	/** The timelines an earlier version holds, to compare with; null when it is gone. */
	async readVersionScenes({ projectId, versionId }: { projectId: string; versionId: string }): Promise<TScene[] | null> {
		const stored = await this.projectsAdapter.readVersion(projectId, versionId);
		return stored && scenesFromStored((await this.inThisFormat(projectId, stored)).scenes);
	}

	/** The timelines from before the draft that staged this note's edit for review, and the draft's changes (agent/staged-draft.ts). */
	async loadStagedDraft({ projectId, noteId }: { projectId: string; noteId: string }): Promise<{ scenes: TScene[]; changes: string } | null> {
		const kept = await this.projectsAdapter.stagedDraft(projectId, noteId);
		return kept && { scenes: scenesFromStored((await this.inThisFormat(projectId, kept.project)).scenes), changes: kept.changes };
	}

	async loadAllProjects(): Promise<TProject[]> {
		await this.ensureMigrations();
		const projectIds = await this.projectsAdapter.list();
		const projects: TProject[] = [];

		for (const id of projectIds) {
			try {
				const result = await this.loadProject({ id });
				if (result?.project) projects.push(result.project);
			} catch (error) {
				if (!(error instanceof ProjectVersionError)) throw error;
			}
		}

		return projects.sort(
			(a, b) => b.metadata.updatedAt.getTime() - a.metadata.updatedAt.getTime(),
		);
	}

	async deleteProject({ id }: { id: string }): Promise<void> {
		await this.projectsAdapter.remove(id);
		this.forgetMediaManifest({ projectId: id });
	}

	async saveMediaAsset({
		projectId,
		mediaAsset,
		staged = false,
		onThumbnailStored,
		restore = false,
		onRestored,
		onUpload,
		cancel,
		copyFrom,
	}: {
		projectId: string;
		mediaAsset: MediaAsset;
		/** Another project that has the same medium: the server copies its file, so no bytes pass through the page. */
		copyFrom?: string;
		/** Saved for a draft that has not committed: hidden from loads until promoteMediaAssets. */
		staged?: boolean;
		onThumbnailStored?: (url: string | undefined) => void;
		restore?: boolean;
		onRestored?: (metadata: MediaAssetData) => void;
		/** Reports the file's bytes as they are uploaded (nothing is uploaded when the server kept the file). */
		onUpload?: UploadProgress;
		/** Stops the upload while the file's bytes are sent (see DiskAdapter.saveMedia): it rejects, and nothing is stored. */
		cancel?: AbortSignal;
	}): Promise<void> {

		let thumbnailUrl = mediaAsset.thumbnailUrl;
		const reference = parseMediaThumbnailReference(thumbnailUrl);
		if (reference && thumbnailUrl) {
			if (reference.projectId !== projectId || reference.mediaId !== mediaAsset.id) {
				thumbnailUrl = await copyThumbnail(reference);
			} else {
				const removed = this.removedThumbnails.get(mediaAsset.file);
				if (removed?.has(thumbnailUrl)) thumbnailUrl = removed.get(thumbnailUrl);
			}
		}
		const metadata: MediaAssetData = {
			id: mediaAsset.id,
			name: mediaAsset.name,
			fileName: mediaAsset.file.name,
			fileType: mediaAsset.file.type,
			type: mediaAsset.type,
			size: mediaAsset.file.size,
			lastModified: mediaAsset.file.lastModified,
			width: mediaAsset.width,
			height: mediaAsset.height,
			duration: mediaAsset.duration,
			fps: mediaAsset.fps,
			...(mediaAsset.hasVariableGifDelay && { hasVariableGifDelay: true }),
			...(mediaAsset.importedFrom && { importedFrom: mediaAsset.importedFrom }),
			hasAudio: mediaAsset.hasAudio,
			thumbnailUrl,
			ephemeral: mediaAsset.ephemeral,
			...(mediaAsset.words ? { words: mediaAsset.words } : {}),
			...(mediaAsset.beats && { beats: mediaAsset.beats }),
			...(audioTrackOf(mediaAsset) > 0 && { audioTrack: audioTrackOf(mediaAsset) }),
			...(trackCount(mediaAsset.audioTracks) && { audioTracks: mediaAsset.audioTracks }),
			...(mediaAsset.credit && { credit: mediaAsset.credit }),
			...(mediaAsset.light && { light: mediaAsset.light }),
			...(staged ? { staged: true } : {}),
		};

		// Undo of a removal: the server kept the file, so nothing is uploaded (or read whole from the server).
		const kept = restore ? await this.projectsAdapter.restoreKeptMedia(projectId, metadata) : null;
		let stored: MediaAssetData;
		if (kept !== null) {
			if (!isRemoteMediaFile(mediaAsset.file)) recordMediaFileVersion(mediaAsset.file, kept || null, this.projectsAdapter.mediaUrl(projectId, mediaAsset.id));
			stored = await this.projectsAdapter.saveMediaMetadata(projectId, metadata, true);
		} else if (copyFrom) {
			stored = await this.projectsAdapter.copyProjectFile(projectId, metadata, copyFrom);
		} else if (isRemoteMediaFile(mediaAsset.file) && mediaAsset.file.agentPath) {
			const copied = await this.projectsAdapter.copyAgentFile(projectId, metadata, mediaAsset.file);
			stored = copied.stored;
			// From now on the project's own copy is read: the agent's file can change or go.
			mediaAsset.file = copied.file;
			mediaAsset.url = copied.file.url;
		} else {
			// Its bytes on the server are gone too: nothing could be read to upload.
			if (restore && isRemoteMediaFile(mediaAsset.file)) throw new RemovedMediaGone(mediaAsset.name);
			// A file read from the server is uploaded whole: to another project, or back after a removal.
			const file = await wholeMediaFile(mediaAsset.file);
			stored = await this.projectsAdapter.saveMedia(projectId, metadata, file, restore, onUpload, cancel);
		}
		this.manifests.get(projectId)?.set(stored.id, stored);
		onThumbnailStored?.(stored.thumbnailUrl);
		if (restore) onRestored?.(stored);
	}

	/** Sets (or replaces) the spoken words stored with a media file. */
	async setMediaWords({ projectId, id, words }: { projectId: string; id: string; words: import("@/media/words").SourceWord[] | undefined }): Promise<void> {
		await this.updateMetadata(projectId, id, (metadata) => {
			if (!metadata) throw new Error(`Media ${id} is not stored`);
			const { words: _old, ...rest } = metadata;
			return words ? { ...rest, words } : rest;
		});
	}

	/** Sets the beats kept with a media file, or whether they are shown. */
	async setMediaBeats({ projectId, id, beats }: { projectId: string; id: string; beats: MediaBeats }): Promise<void> {
		await this.updateMetadata(projectId, id, (metadata) => (metadata ? { ...metadata, beats } : null));
	}

	/**
	 * The words stored with a media file now, read anew: they were written on the server (an agent's
	 * get_words), past the list this editor keeps. Undefined when it has none or is gone.
	 */
	async readMediaWords({ projectId, id }: { projectId: string; id: string }): Promise<MediaAssetData["words"]> {
		await this.metadataWrites.get(`${projectId}/${id}`);
		return (await this.fetchManifest({ projectId })).get(id)?.words;
	}

	/**
	 * Sets the audio track a media file is heard on (`track` 0 is the first) and how many it has. Its stored
	 * words and beats go: they were heard on the track before.
	 */
	async setMediaAudioTrack({ projectId, id, track, tracks }: { projectId: string; id: string; track: number; tracks: number }): Promise<void> {
		await this.updateMetadata(projectId, id, (metadata) => {
			if (!metadata) throw new Error(`Media ${id} is not stored`);
			const { words: _words, beats: _beats, audioTrack: _track, audioTracks: _tracks, ...rest } = metadata;
			return { ...rest, ...(track > 0 && { audioTrack: track }), ...(trackCount(tracks) && { audioTracks: tracks }) };
		});
	}

	/** Records that the full quality of a light media file is wanted again, or stopped. */
	async setMediaLight({ projectId, id, light }: { projectId: string; id: string; light: LightVersion }): Promise<void> {
		await this.updateMetadata(projectId, id, (metadata) => (metadata?.light ? { ...metadata, light } : null));
	}

	/**
	 * Puts the fetched full version of an online video in the place of the light one stored as `id`, and gives
	 * back the asset as it is now stored; null when the media is gone or is not that light version any more.
	 */
	async takeFullVersion({ projectId, id, url, path, video }: {
		projectId: string; id: string; url: string; path: string;
		video: { width: number; height: number; duration: number; fps: number; hasAudio: boolean };
	}): Promise<MediaAsset | null> {
		await this.metadataWrites.get(`${projectId}/${id}`);
		const metadata = await this.projectsAdapter.takeFullVersion(projectId, id, { url, path, ...video });
		if (!metadata) return null;
		this.manifests.get(projectId)?.set(id, metadata);
		return this.readMediaAsset({ projectId, metadata });
	}

	/** Records the file a stored asset was converted from (a GIF stored as video), so choosing that file again reuses the asset. */
	async setMediaImportedFrom({ projectId, id, importedFrom }: { projectId: string; id: string; importedFrom: ImportedFile }): Promise<void> {
		await this.updateMetadata(projectId, id, (metadata) => metadata ? { ...metadata, importedFrom } : null);
	}

	/**
	 * Records that a relink took a medium whose file is gone out of the timeline: it is not reported missing the
	 * next time the project opens, unless a clip uses it again (an Undo).
	 */
	async setMediaReplaced({ projectId, id }: { projectId: string; id: string }): Promise<void> {
		await this.updateMetadata(projectId, id, (metadata) => (metadata && !metadata.replaced ? { ...metadata, replaced: true } : null));
	}

	/**
	 * Clears the staged mark of media whose draft committed, or that the person imported again, so
	 * every later load includes them.
	 */
	async promoteMediaAssets({ projectId, ids }: { projectId: string; ids: string[] }): Promise<void> {
		for (const id of ids) {
			await this.updateMetadata(projectId, id, (metadata) => {
				if (!metadata?.staged) return null;
				const { staged: _staged, ...promoted } = metadata;
				return promoted;
			});
		}
	}

	/** Writes `change(metadata)` of a stored asset (null: nothing to write), after its earlier writes. */
	private updateMetadata(projectId: string, id: string, change: (metadata: MediaAssetData | undefined) => MediaAssetData | null): Promise<void> {
		const key = `${projectId}/${id}`;
		const write = (this.metadataWrites.get(key) ?? Promise.resolve()).then(async () => {
			const metadata = (this.manifests.get(projectId) ?? (await this.fetchManifest({ projectId }))).get(id);
			const updated = change(metadata);
			if (!updated) return;
			await this.projectsAdapter.updateMediaMetadata(projectId, updated);
			this.manifests.get(projectId)?.set(id, updated);
			if (this.fetchesInFlight.get(projectId)) {
				let written = this.writtenDuringFetch.get(projectId);
				if (!written) this.writtenDuringFetch.set(projectId, written = new Map());
				written.set(id, updated);
			}
		});
		const settled = write.catch(() => {});
		this.metadataWrites.set(key, settled);
		void settled.then(() => {
			if (this.metadataWrites.get(key) === settled) this.metadataWrites.delete(key);
		});
		return write;
	}

	/** The ids of the project's media whose files are on disk now; null when the server could not say. */
	async storedMediaIds({ projectId, signal }: { projectId: string; signal: AbortSignal }): Promise<Set<string> | null> {
		try {
			return new Set(await this.projectsAdapter.storedMediaIds(projectId, signal));
		} catch {
			return null;
		}
	}

	hasStoredMediaAsset({ projectId, id, signal }: { projectId: string; id: string; signal: AbortSignal }): Promise<boolean> {
		return this.projectsAdapter.hasStoredMediaAsset(projectId, id, signal);
	}

	async loadMediaAsset({
		projectId,
		id,
	}: {
		projectId: string;
		id: string;
	}): Promise<MediaAsset | null> {
		const metadata = this.manifests.get(projectId)?.get(id) ?? (await this.fetchManifest({ projectId })).get(id);
		if (!metadata) return null;
		return this.readMediaAsset({ projectId, metadata });
	}

	/** As loadMediaAsset, with its details read from disk again: another tab may have changed them. */
	async reloadMediaAsset({ projectId, id }: { projectId: string; id: string }): Promise<MediaAsset | null> {
		const metadata = (await this.fetchManifest({ projectId })).get(id);
		return metadata ? this.readMediaAsset({ projectId, metadata }) : null;
	}

	private async fetchManifest({ projectId }: { projectId: string }): Promise<Map<string, MediaAssetData>> {
		this.fetchesInFlight.set(projectId, (this.fetchesInFlight.get(projectId) ?? 0) + 1);
		let list: MediaAssetData[];
		try {
			list = await this.projectsAdapter.mediaList(projectId);
		} finally {
			const left = (this.fetchesInFlight.get(projectId) ?? 1) - 1;
			if (left) this.fetchesInFlight.set(projectId, left);
			else this.fetchesInFlight.delete(projectId);
		}
		const manifest = new Map(list.map((item) => [item.id, item] as const));
		// A metadata write that landed while the list was on its way is newer than the list's entry.
		for (const [id, metadata] of this.writtenDuringFetch.get(projectId) ?? []) {
			if (manifest.has(id)) manifest.set(id, metadata);
		}
		if (!this.fetchesInFlight.has(projectId)) this.writtenDuringFetch.delete(projectId);
		this.manifests.delete(projectId);
		this.manifests.set(projectId, manifest);
		for (const id of this.manifests.keys()) {
			if (this.manifests.size <= StorageService.MANIFEST_LIMIT) break;
			this.manifests.delete(id);
		}
		return manifest;
	}

	/** Drops the cached media list of a project (closed or deleted). */
	forgetMediaManifest({ projectId }: { projectId: string }): void {
		this.manifests.delete(projectId);
	}

	async storeMissingMediaThumbnail(projectId: string, asset: MediaAsset, thumbnail: string, signal: AbortSignal): Promise<string> {
		const revision = mediaFileVersion(asset.file);
		if (!revision) return thumbnail;
		try {
			const response = await fetch(`${this.projectsAdapter.mediaUrl(projectId, asset.id)}/thumbnail`, {
				method: "POST", headers: { "X-Media-Revision": revision }, body: thumbnail, signal,
			});
			if (response.ok) return (await response.json()).url;
		} catch {
			// A read-only folder or interrupted write still allows a thumbnail in this session.
		}
		return thumbnail;
	}

	private async readMediaAsset({
		projectId,
		metadata,
		signal,
	}: {
		projectId: string;
		metadata: MediaAssetData;
		signal?: AbortSignal;
	}): Promise<MediaAsset> {
		const id = metadata.id;
		const url = this.projectsAdapter.mediaUrl(projectId, id);
		const name = metadata.fileName ?? metadata.name;
		// Saved files are read from the server when they are needed, not on open: a one-byte read checks
		// the file is there and tells its size. Video and sound are then read in parts as they are played,
		// drawn or exported; the preview draws an image from its URL; a 3D model or a thumbnail reads its
		// file whole when it needs it (wholeMediaFile). A reply that stops arriving is given up as for every
		// read of a saved file, so a project's media load always ends (the file is then missing).
		const response = await openSavedMedia({ url, name, range: true, signal }).catch((error) => {
			if (signal?.aborted) throw error;
			throw new Error(`Media ${id} cannot be read`, { cause: error });
		});
		let file: MediaFile;
		const revision = response.headers.get("X-Media-Revision");
		if (response.status === 206 || !response.body) {
			const size = Number(response.headers.get("X-File-Size") ?? response.headers.get("Content-Range")?.split("/")[1]);
			if (!Number.isSafeInteger(size) || size <= 0) throw new Error(`Media ${id} cannot be read`);
			const modified = Number(response.headers.get("X-File-Modified") ?? Number.NaN);
			file = new RemoteMediaFile({
				name, type: metadata.fileType ?? response.headers.get("Content-Type") ?? "", size,
				lastModified: metadata.lastModified, url, ...(revision && { revision }),
				...(Number.isFinite(modified) && { modified }),
			});
		} else {
			// A small file read whole, or a server that ignored the range and sent all of it.
			file = new File([response.body], name, {
				type: metadata.fileType ?? response.headers.get("Content-Type") ?? "", lastModified: metadata.lastModified,
			});
			recordMediaFileVersion(file, revision, url);
		}

		return {
			id: metadata.id,
			name: metadata.name,
			type: metadata.type,
			file,
			url,
			width: metadata.width,
			height: metadata.height,
			duration: metadata.duration,
			fps: metadata.fps,
			...(metadata.hasVariableGifDelay && { hasVariableGifDelay: true }),
			...(isImportedFile(metadata.importedFrom) && { importedFrom: metadata.importedFrom }),
			hasAudio: metadata.hasAudio,
			thumbnailUrl: metadata.thumbnailUrl,
			ephemeral: metadata.ephemeral,
			...(metadata.words ? { words: parseSourceWords(metadata.words) ?? undefined } : {}),
			...(metadata.beats && { beats: parseMediaBeats(metadata.beats) ?? undefined }),
			...(audioTrackOf(metadata) > 0 && { audioTrack: audioTrackOf(metadata) }),
			...(trackCount(metadata.audioTracks) && { audioTracks: metadata.audioTracks }),
			...credited(metadata.credit),
			...lightened(metadata.light),
		};
	}

	/**
	 * Loads every media asset: the metadata list is fetched once (and cached) and files are read with
	 * bounded concurrency. Aborting `signal` stops starting new reads and rejects. A file that cannot
	 * be read is left out and reported through `onFailed`.
	 */
	async loadAllMediaAssets({
		projectId,
		concurrency = 8,
		onProgress,
		onFailed,
		signal,
		usedIds,
		excludeIds,
		first,
		onFirstLoaded,
	}: {
		projectId: string;
		concurrency?: number;
		onProgress?: (progress: { loaded: number; total: number }) => void;
		onFailed?: (failure: MediaLoadFailure) => void;
		signal?: AbortSignal;
		/** Media the project's timeline uses: staged media are loaded only when listed here. */
		usedIds?: ReadonlySet<string>;
		excludeIds?: ReadonlySet<string>;
		/** Media read before the others, e.g. the ones the timeline shows. */
		first?: ReadonlySet<string>;
		/** Called once every `first` medium is read or has failed, with those read, while the others still load. */
		onFirstLoaded?: (assets: MediaAsset[]) => void;
	}): Promise<MediaAsset[]> {
		// Staged media belong to a draft still loading (maybe in another tab): skipped unless the
		// saved timeline already uses them (the draft committed but its promotion did not finish).
		const list = [...(await this.fetchManifest({ projectId })).values()].filter((metadata) => !excludeIds?.has(metadata.id) && (!metadata.staged || usedIds?.has(metadata.id)));
		const items: (MediaAsset | null)[] = new Array(list.length).fill(null);
		// Reads start with the `first` media; the result keeps the list's order.
		const isFirst = (index: number) => first?.has(list[index].id) ?? false;
		const order = list.map((_, index) => index).sort((a, b) => Number(isFirst(b)) - Number(isFirst(a)));
		let firstLeft = order.filter(isFirst).length;
		let firstReported = false;
		const reportFirst = () => {
			if (firstReported) return;
			firstReported = true;
			onFirstLoaded?.(order.filter(isFirst).flatMap((index) => items[index] ?? []));
		};
		if (firstLeft === 0) reportFirst();
		let next = 0;
		let loaded = 0;
		const worker = async () => {
			while (next < order.length) {
				signal?.throwIfAborted();
				const index = order[next++];
				const metadata = list[index];
				try {
					items[index] = await this.readMediaAsset({ projectId, metadata, signal });
				} catch (error) {
					if (signal?.aborted) throw error;
					console.error(`Failed to load media ${metadata.id}:`, error);
					if (!metadata.replaced || usedIds?.has(metadata.id)) onFailed?.({
						id: metadata.id,
						name: metadata.name,
						error: error instanceof Error ? error.message : String(error),
						...(metadata.type === "video" && metadata.hasAudio !== undefined && { hasAudio: metadata.hasAudio }),
					});
				}
				loaded++;
				onProgress?.({ loaded, total: list.length });
				if (isFirst(index) && --firstLeft === 0) reportFirst();
			}
		};
		await Promise.all(Array.from({ length: Math.min(Math.max(1, concurrency), list.length) }, worker));
		signal?.throwIfAborted();
		return items.filter((item): item is MediaAsset => item !== null);
	}

	async captureRemovedThumbnail(asset: MediaAsset, restoring = false): Promise<void> {
		const url = asset.thumbnailUrl;
		const reference = parseMediaThumbnailReference(url);
		if (!url || !reference) return;
		const thumbnail = await copyThumbnail(reference);
		let removed = this.removedThumbnails.get(asset.file);
		// A redo can reach disk after the file PUT but before the restoring metadata POST.
		if (restoring && thumbnail === undefined && removed?.has(url)) return;
		if (!removed) this.removedThumbnails.set(asset.file, removed = new Map());
		removed.set(url, thumbnail);
	}

	async deleteMediaAsset({
		projectId,
		id,
		preserveForUndo = false,
	}: {
		projectId: string;
		id: string;
		preserveForUndo?: boolean;
	}): Promise<void> {
		const manifest = this.manifests.get(projectId);
		const previous = manifest?.get(id);
		await this.projectsAdapter.removeMedia(projectId, id, preserveForUndo);
		// Undo may already have published new metadata while the delete response was delayed.
		if (manifest?.get(id) === previous) manifest?.delete(id);
	}

	async deleteProjectMedia({
		projectId,
	}: {
		projectId: string;
	}): Promise<void> {
		await this.projectsAdapter.removeProjectMedia(projectId);
		this.manifests.delete(projectId);
	}

	async clearAllData(): Promise<void> {
		await this.projectsAdapter.clear();
		// project-specific media and timelines cleaned up when projects are deleted
	}

	async getStorageInfo(): Promise<{
		projects: number;
		isOPFSSupported: boolean;
		isIndexedDBSupported: boolean;
	}> {
		const projectIds = await this.projectsAdapter.list();

		return {
			projects: projectIds.length,
			isOPFSSupported: this.isOPFSSupported(),
			isIndexedDBSupported: this.isIndexedDBSupported(),
		};
	}

	async getProjectStorageInfo({ projectId }: { projectId: string }): Promise<{
		mediaItems: number;
	}> {
		const mediaIds = await this.projectsAdapter.mediaList(projectId);

		return {
			mediaItems: mediaIds.length,
		};
	}

	async loadSavedSounds(): Promise<SavedSoundsData> {
		try {
			const savedSoundsData = await this.savedSoundsAdapter.get("user-sounds");
			return (
				savedSoundsData || {
					sounds: [],
					lastModified: new Date().toISOString(),
				}
			);
		} catch (error) {
			console.error("Failed to load saved sounds:", error);
			return { sounds: [], lastModified: new Date().toISOString() };
		}
	}

	async saveSoundEffect({
		soundEffect,
	}: {
		soundEffect: SoundEffect;
	}): Promise<void> {
		try {
			const currentData = await this.loadSavedSounds();

			if (currentData.sounds.some((sound) => sound.id === soundEffect.id)) {
				return; // Already saved
			}

			const savedSound: SavedSound = {
				id: soundEffect.id,
				name: soundEffect.name,
				username: soundEffect.username,
				previewUrl: soundEffect.previewUrl,
				downloadUrl: soundEffect.downloadUrl,
				duration: soundEffect.duration,
				tags: soundEffect.tags,
				license: soundEffect.license,
				savedAt: new Date().toISOString(),
			};

			const updatedData: SavedSoundsData = {
				sounds: [...currentData.sounds, savedSound],
				lastModified: new Date().toISOString(),
			};

			await this.savedSoundsAdapter.set({
				key: "user-sounds",
				value: updatedData,
			});
		} catch (error) {
			console.error("Failed to save sound effect:", error);
			throw error;
		}
	}

	async removeSavedSound({ soundId }: { soundId: number }): Promise<void> {
		try {
			const currentData = await this.loadSavedSounds();

			const updatedData: SavedSoundsData = {
				sounds: currentData.sounds.filter((sound) => sound.id !== soundId),
				lastModified: new Date().toISOString(),
			};

			await this.savedSoundsAdapter.set({
				key: "user-sounds",
				value: updatedData,
			});
		} catch (error) {
			console.error("Failed to remove saved sound:", error);
			throw error;
		}
	}

	async isSoundSaved({ soundId }: { soundId: number }): Promise<boolean> {
		try {
			const currentData = await this.loadSavedSounds();
			return currentData.sounds.some((sound) => sound.id === soundId);
		} catch (error) {
			console.error("Failed to check if sound is saved:", error);
			return false;
		}
	}

	async clearSavedSounds(): Promise<void> {
		try {
			await this.savedSoundsAdapter.remove("user-sounds");
		} catch (error) {
			console.error("Failed to clear saved sounds:", error);
			throw error;
		}
	}

	isOPFSSupported(): boolean {
		return OPFSAdapter.isSupported();
	}

	isIndexedDBSupported(): boolean {
		return "indexedDB" in window;
	}

	isFullySupported(): boolean {
		return typeof fetch !== "undefined";
	}
}

export const storageService = new StorageService();
export { StorageService };

async function copyThumbnail({ projectId, mediaId }: { projectId: string; mediaId: string }): Promise<string | undefined> {
	try {
		const url = `/api/storage/projects/${projectId}/media/${mediaId}/thumbnail`;
		const response = await fetch(url, { headers: { Accept: "text/plain" }, signal: AbortSignal.timeout(2_000) });
		if (!response.ok) return;
		const thumbnail = await response.text();
		return /^data:image\//i.test(thumbnail) ? thumbnail : undefined;
	} catch {
		// The copied media file is still usable if its thumbnail cannot be fetched.
	}
}
