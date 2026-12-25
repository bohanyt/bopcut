import { localizeErrorDetail } from "@/i18n/error-details";
import { beginPageWork } from "@/core/page-work";
import { readAheadFor } from "@/media/read-ahead";
import { getBrowserTranslator } from "@/i18n/browser";
import { releaseMediaAssetUrls } from "@/media/url-release";
import { generateImageThumbnail, processMediaFile, type ProcessedMediaAsset } from "@/media/processing";
import { readVideoThumbnail } from "@/media/mediabunny";
import { isLottieFile, isModelFile } from "@/media/media-utils";
import { modelPicture } from "@/model3d/picture";
import { forgetSharedReads, mediaFileUrl, wholeMediaFile, type MediaFile } from "@/media/media-file";
import { thumbnailActivity } from "@/media/thumbnail-activity";
import { ThumbnailQueue } from "@/media/thumbnail-queue";
import { Filmstrips, type Stretch } from "@/media/filmstrip";
import { readFilmstrip } from "@/media/filmstrip-read";
import type { EditorCore } from "@/core";
import { toast } from "sonner";
import { dismissToast } from "@/utils/toast";
import type { MediaAsset, MediaLoadFailure, MediaType } from "@/media/types";
import { type LightVersion, lightVersionOf } from "@/media/light-version";
import type { UndecodableVideoDetails } from "@/media/video-probe";
import { storageService } from "@/services/storage/service";
import { parseMediaThumbnailReference } from "@/services/storage/media-thumbnail-reference";
import { generateUUID } from "@/utils/id";
import { waveformCache } from "@/services/waveform-cache/service";
import { loadedModelTools, ModelGraphicsError } from "@/model3d/graphics";
import { releaseSpacePictures } from "@/space3d/pictures";
import { loadedLottieTools } from "@/lottie/lottie-tools";
import { BatchCommand, RemoveMediaAssetCommand } from "@/commands";
import { isSameImportedFile } from "@/media/imported-file";
import { isLockedElement } from "@/timeline/lock";
import { LOCKED_CLIPS_TOAST_ID } from "@/timeline/locked-toast";
import type { ImportedFile } from "@/services/storage/types";
import { readMediaCredit } from "@/sounds/sound-credit";
import { elementMediaIds } from "@/timeline/element-media";
import type { UploadProgress } from "@/services/storage/disk-adapter";

/** Media ids used by elements anywhere in these scenes. */
/** A missing media forgetMissing dropped, for restoreMissing on Undo. */
export type ForgottenMissing = { projectId: string; failure: MediaLoadFailure };

export function mediaIdsInScenes(scenes: readonly { tracks: { main: { elements: readonly unknown[] }; overlay: readonly { elements: readonly unknown[] }[]; audio: readonly { elements: readonly unknown[] }[] } }[]): Set<string> {
	return new Set(usedMediaNames(scenes).keys());
}

type ClipTrack = { locked?: boolean; elements: readonly { mediaId?: unknown; locked?: boolean }[] };
type ClipScenes = readonly { tracks: { main: ClipTrack; overlay: readonly ClipTrack[]; audio: readonly ClipTrack[] } }[];

function countMediaClips(scenes: ClipScenes, ids: readonly string[], counts: (track: ClipTrack, element: ClipTrack["elements"][number]) => boolean): number {
	const wanted = new Set(ids);
	let count = 0;
	for (const scene of scenes) {
		for (const track of [scene.tracks.main, ...scene.tracks.overlay, ...scene.tracks.audio]) {
			for (const element of track.elements) {
				if (typeof element.mediaId === "string" && wanted.has(element.mediaId) && counts(track, element)) count++;
			}
		}
	}
	return count;
}

/** How many clips in the scenes (every Mix and compound content) play one of these media. */
export function clipsUsingMedia(scenes: ClipScenes, ids: readonly string[]): number {
	return countMediaClips(scenes, ids, () => true);
}

/** How many of those clips are locked (themselves or by their track). */
export function lockedClipsUsingMedia(scenes: ClipScenes, ids: readonly string[]): number {
	return countMediaClips(scenes, ids, isLockedElement);
}

/** Each media id the scenes use (LUTs of effects too), with the name of the first clip that uses it. */
export function usedMediaNames(scenes: readonly { tracks: { main: { elements: readonly unknown[] }; overlay: readonly { elements: readonly unknown[] }[]; audio: readonly { elements: readonly unknown[] }[] } }[]): Map<string, string> {
	const names = new Map<string, string>();
	for (const scene of scenes) {
		for (const track of [scene.tracks.main, ...scene.tracks.overlay, ...scene.tracks.audio]) {
			for (const element of track.elements as { name?: unknown }[]) {
				for (const id of elementMediaIds(element)) {
					if (!names.has(id)) names.set(id, typeof element.name === "string" && element.name ? element.name : id);
				}
			}
		}
	}
	return names;
}

/** Outcome of discarding staged imports: ids removed from storage, and those that could not be. */
export type DiscardResult = { removed: string[]; failed: { id: string; error: string }[] };
export type MediaImportSession = { projectId: string; signal: AbortSignal };

type MediaRetry = {
	original: MediaAsset | undefined;
	read: Promise<{ asset: MediaAsset } | { failure: MediaLoadFailure }>;
};

type BinWrite = { asset: MediaAsset | null; done: Promise<void>; started?: Promise<void> };

/**
 * How long a bin write waits for the reply to the previous one on the same media before going ahead:
 * a reply that never comes (a server that hangs) does not hold an Undo or Redo forever. A request that
 * reached the server still runs in order there, under the project lock.
 */
export const BIN_WRITE_WAIT_MS = 30_000;

/** Resolves once `reply` settles, or after `ms` if it has not by then. */
function replyOrAfter(reply: Promise<void>, ms: number): Promise<void> {
	return new Promise((resolve) => {
		const timer = setTimeout(resolve, ms);
		void reply.finally(() => {
			clearTimeout(timer);
			resolve();
		});
	});
}

export class MediaManager {
	/** See BIN_WRITE_WAIT_MS; tests shorten it. */
	binWriteWaitMs = BIN_WRITE_WAIT_MS;
	private assets: MediaAsset[] = [];
	private isLoading = false;
	/** Bumped by every load and clear: a load that is no longer the latest never writes its result. */
	private loadGeneration = 0;
	private loadController: AbortController | null = null;
	/** Project whose stored media are fully in `assets` (null while loading or after a clear). */
	private loadedProjectId: string | null = null;
	/** Stored media of the loaded project that could not be read (see retryMissingMedia). */
	private missing: MediaLoadFailure[] = [];
	private retries = new Map<string, MediaRetry>();
	/**
	 * Media of the open project known to be in its stored files: read at open or by a retry, or saved there
	 * by an import or a published draft import. The ones looked for on disk.
	 */
	private readFromDisk = new Set<string>();
	private storedCheck: Promise<MediaLoadFailure[]> | null = null;
	/**
	 * Imports saved to storage but not published to `assets` yet (agent drafts before they commit).
	 * Nothing can use them, so discarding them can never break a clip or a history entry.
	 */
	private staged = new Map<string, { projectId: string; asset: MediaAsset | null; namesProject?: boolean }>();
	private pendingPublications = new Map<string, { binChanged: boolean }>();
	private binWrites = new Map<string, Map<string, BinWrite>>();
	private loadingBinChanges: { projectId: string; changes: Map<string, MediaAsset | null> } | null = null;
	/** Words written to storage during a load of the project's media (see storedMediaWords): set once it ends. */
	private wordsDuringLoad: { generation: number; projectId: string; words: Map<string, MediaAsset["words"]> } | null = null;
	private listeners = new Set<() => void>();
	/** Reads pictures for the lists and the timeline while nothing else needs the decoder. */
	private readonly thumbnails: ThumbnailQueue<object>;
	/** The pictures of video clips on the timeline. */
	readonly filmstrips = new Filmstrips();
	private failedThumbnails = new WeakSet<MediaFile>();
	private thumbnailListeners = new Map<string, Set<() => void>>();

	constructor(private editor: EditorCore) {
		this.thumbnails = new ThumbnailQueue(thumbnailActivity(editor));
	}

	subscribeThumbnail(id: string, listener: () => void): () => void {
		const listeners = this.thumbnailListeners.get(id) ?? new Set();
		listeners.add(listener);
		this.thumbnailListeners.set(id, listeners);
		return () => {
			listeners.delete(listener);
			if (listeners.size === 0) this.thumbnailListeners.delete(id);
		};
	}

	requestThumbnail(asset: MediaAsset): () => void {
		const session = this.startImport();
		if (this.editor.renderOnly || !session || asset.thumbnailUrl || this.failedThumbnails.has(asset.file) ||
			(asset.type !== "video" && (asset.type !== "image" || isLottieFile(asset.file)))) return () => {};
		return this.thumbnails.request(asset, async (jobSignal) => {
			const signal = AbortSignal.any([jobSignal, session.signal]);
			const current = () => this.assets.find(({ id, file }) => id === asset.id && file === asset.file);
			const target = current();
			if (!target || target.thumbnailUrl || this.failedThumbnails.has(asset.file)) return;
			let thumbnail: string | null;
			try {
				signal.throwIfAborted();
				if (asset.type === "video") {
					thumbnail = await readVideoThumbnail(asset.file, signal);
				} else if (isModelFile(asset.file)) {
					thumbnail = await modelPicture({ id: asset.id, file: asset.file, signal });
				} else {
					// An image is small and read whole.
					const file = await wholeMediaFile(asset.file, signal);
					const url = URL.createObjectURL(file);
					try {
						thumbnail = (await generateImageThumbnail({ url, file, signal })).thumbnailUrl;
					} finally {
						URL.revokeObjectURL(url);
					}
				}
				if (!thumbnail) throw new Error("Thumbnail is unavailable");
			} catch (error) {
				if (error instanceof ModelGraphicsError) return "again";
				if (!signal.aborted) this.failedThumbnails.add(asset.file);
				return;
			}
			signal.throwIfAborted();
			if (!current() || current()?.thumbnailUrl) return;
			const thumbnailUrl = await storageService.storeMissingMediaThumbnail(session.projectId, asset, thumbnail, signal);
			signal.throwIfAborted();
			const updated = current();
			if (!updated || updated.thumbnailUrl) return;
			// Thumbnail-only notifications avoid recomputing the editor's media and scene snapshots.
			updated.thumbnailUrl = thumbnailUrl;
			this.thumbnailListeners.get(updated.id)?.forEach((listener) => listener());
		});
	}

	/** Reads the pictures of these stretches of a video into `filmstrips`, once the editor is at rest. The answer calls it off. */
	requestFilmstrip({ id, file }: MediaAsset, stretches: Stretch[]): () => void {
		return this.thumbnails.request({}, (signal) => readFilmstrip({ media: { id, file }, stretches, strips: this.filmstrips, signal }));
	}

	startImport(): MediaImportSession | null {
		const { project } = this.editor;
		const projectId = project.getActiveOrNull()?.metadata.id;
		return projectId && project.canImportMedia(projectId) ? { projectId, signal: project.getSessionSignal() } : null;
	}

	private isCurrentImport({ projectId, signal }: MediaImportSession): boolean {
		return !signal.aborted && this.editor.project.getSessionSignal() === signal &&
			this.editor.project.canImportMedia(projectId);
	}

	persistBinChange({ projectId, id, asset, removedAsset, ifMissing = false }: {
		projectId: string;
		id: string;
		asset: MediaAsset | null;
		removedAsset?: MediaAsset;
		/** Upload `asset` only if its bytes are not stored (Undo of a removal whose delete was never sent). */
		ifMissing?: boolean;
	}): Promise<void> {
		this.markBinChanged({ projectId, id, asset });
		let writes = this.binWrites.get(projectId);
		if (!writes) this.binWrites.set(projectId, writes = new Map());
		const projectWrites = writes;
		const reference = parseMediaThumbnailReference((asset ?? removedAsset)?.thumbnailUrl);
		const pending = projectWrites.get(id);
		const previous = pending?.started;
		const started = Promise.withResolvers<void>();
		// A removed file stays on the server for a day, so Undo uploads nothing (see removeMedia). The next
		// write waits for this one's reply (at most binWriteWaitMs): an Undo's small request must not reach
		// the server before the delete.
		const send = () => {
			try {
				return (asset
					? storageService.saveMediaAsset({
						projectId, mediaAsset: asset, restore: true,
						onRestored: ({ words }) => {
							if (!this.assets.includes(asset)) return;
							asset.words = words;
							this.assets = [...this.assets];
							this.notify();
						},
						...(reference && { onThumbnailStored: (url: string | undefined) => {
							if (asset.thumbnailUrl === url || !this.assets.includes(asset)) return;
							asset.thumbnailUrl = url;
							this.assets = [...this.assets];
							this.notify();
						} }),
					})
					: storageService.deleteMediaAsset({ projectId, id, preserveForUndo: true })).finally(() => started.resolve());
			} catch (error) {
				started.resolve();
				throw error;
			}
		};
		// Capture a projected thumbnail before its metadata disappears. Undo waits for the delete's reply,
		// and Redo for the restore, so neither overtakes the other.
		const write = (): Promise<void> => {
			if (asset && ifMissing) {
				// Another tab may have removed the bytes meanwhile. Later writes wait for this check, and a
				// later write (a Redo) replaces the upload.
				return storageService.hasStoredMediaAsset({ projectId, id, signal: AbortSignal.timeout(10_000) })
					.catch(() => false)
					.then((stored) => stored || projectWrites.get(id)?.done !== done ? started.resolve() : send());
			}
			return reference && removedAsset
				? storageService.captureRemovedThumbnail(removedAsset, pending?.asset?.file === removedAsset.file).then(send, send)
				: send();
		};
		const done: Promise<void> = (previous ? replyOrAfter(previous, this.binWriteWaitMs).then(write) : write()).finally(() => {
			if (projectWrites.get(id)?.done === done) projectWrites.delete(id);
			if (!projectWrites.size && this.binWrites.get(projectId) === projectWrites) this.binWrites.delete(projectId);
		});
		projectWrites.set(id, { asset, done, started: started.promise });
		return done;
	}

	/**
	 * A bin change of `id` is decided, though its write may follow later: a late import response must not
	 * republish it, and a project media load still running must not bring back the old entry.
	 */
	markBinChanged({ projectId, id, asset }: { projectId: string; id: string; asset: MediaAsset | null }): void {
		const publication = this.pendingPublications.get(id);
		if (publication) publication.binChanged = true;
		if (this.loadingBinChanges?.projectId === projectId) this.loadingBinChanges.changes.set(id, asset);
	}

	async settleBinWrites(projectId: string): Promise<void> {
		await Promise.allSettled([...(this.binWrites.get(projectId)?.values() ?? [])].map(({ done }) => done));
	}

	/**
	 * The asset already in this project's Media for `file`: the same file chosen again (same name, size
	 * and modification time), also when the asset stores a conversion of it (a GIF stored as video).
	 * Importing it again would store a second copy of the same bytes.
	 */
	findImportedFile(file: Pick<File, "name" | "size" | "lastModified">): MediaAsset | undefined {
		return this.assets.find((asset) => asset.file === file || isSameImportedFile(file, asset.file) ||
			isSameImportedFile(file, asset.importedFrom));
	}

	/**
	 * The asset already in Media for a file the person imports again (see findImportedFile). Media a
	 * draft stored stays staged until a saved timeline uses it, and would leave Media on the next
	 * reopen; importing it is the person keeping it, so it is promoted (in the background: nothing
	 * waits for that write).
	 */
	reuseImportedFile({ session, file }: { session: MediaImportSession; file: File }): MediaAsset | undefined {
		const existing = this.findImportedFile(file);
		if (existing) {
			void storageService.promoteMediaAssets({ projectId: session.projectId, ids: [existing.id] })
				.catch((error) => console.warn("Media imported again may leave Media on the next reopen:", error));
		}
		return existing;
	}

	/**
	 * `files` as they are to be imported, asked first when some look like one recording split into parts: those the
	 * person has joined are one file then (see media/split-import), the one in Media when they were joined before.
	 * Null when they called the import off.
	 */
	async joinSplitFiles({ session, files }: { session: MediaImportSession; files: File[] }): Promise<File[] | null> {
		if (files.length < 2) return files;
		const split = await import("@/media/split-import").catch((error) => {
			// Without its code (an editor left open over an update) only the question is lost, never the files.
			console.warn("Could not look for split recordings:", error);
			return null;
		});
		return split?.joinSplitFiles({ files, signal: session.signal, inMedia: (file) => this.findImportedFile(file)?.file as File | undefined }) ?? files;
	}

	/**
	 * Imports `files` into Media in their order: each is saved and added before the next, while the next
	 * few are already read (probes and thumbnails, most of an import's time; see readAheadFor). A file already in Media is
	 * not imported again. `onFile` reports each file: the asset it added or reused, or null on failure,
	 * with the reason when one was given. With two files or more, a failed one shows no toast of its own:
	 * the caller sums the batch's failures up (see upload-toast).
	 * `onFileStart` tells which file the import is on, and `onFileUpload` how many of its bytes are saved.
	 * `cancel` stops it: a file still being read or sent to the server and the files after it are left
	 * out, while one sent whole is finished (and reported).
	 */
	async importFiles({ session, files, onFile, onFileStart, onFileUpload, cancel }: {
		session: MediaImportSession;
		files: File[];
		onFile?: (result: { index: number; asset: MediaAsset | null; reused: boolean; reason?: string }) => void;
		onFileStart?: (file: { index: number; name: string }) => void;
		onFileUpload?: (upload: { index: number; sent: number; total: number }) => void;
		cancel?: AbortSignal;
	}): Promise<void> {
		const signal = cancel ? AbortSignal.any([session.signal, cancel]) : session.signal;
		const reading = new Map<number, Promise<ProcessedMediaAsset | null>>();
		const reasons = new Map<number, string>();
		const quiet = files.length > 1;
		const read = (index: number) => {
			if (reading.has(index) || this.findImportedFile(files[index])) return;
			reading.set(index, processMediaFile({ file: files[index], signal, quiet, onFailure: (why) => reasons.set(index, why) }));
		};
		try {
			for (const [index, file] of files.entries()) {
				if (!this.isCurrentImport(session) || cancel?.aborted) break;
				onFileStart?.({ index, name: file.name });
				for (let next = index; next < Math.min(files.length, index + 1 + readAheadFor(files, index)); next++) read(next);
				const existing = this.reuseImportedFile({ session, file });
				if (existing) {
					onFile?.({ index, asset: existing, reused: true });
					continue;
				}
				const processed = reading.get(index);
				reading.delete(index);
				const before = new Set(this.assets.map(({ id }) => id));
				const asset = await this.importFile({
					session, file, processed, reuseConversion: true, quiet, onFailure: (why) => reasons.set(index, why),
					onUpload: onFileUpload && ((sent, total) => onFileUpload({ index, sent, total })), cancel,
				});
				if (!this.isCurrentImport(session)) break;
				// Cancelled while it was read: it was left out, not refused.
				if (!asset && cancel?.aborted) break;
				const reason = asset ? undefined : reasons.get(index);
				onFile?.({ index, asset, reused: !!asset && before.has(asset.id), ...(reason !== undefined && { reason }) });
			}
		} finally {
			// Read ahead but not imported (cancelled, or the same file was added meanwhile): give back their URLs.
			for (const pending of reading.values()) {
				void pending.then((processed) => processed && releaseMediaAssetUrls(processed), () => {});
			}
		}
	}

	/**
	 * `file` read (see processMediaFile) and saved into Media. Saving sends the whole file to the editor's
	 * server, which can take minutes for a large one: until it is done, closing the tab asks first (see page-work).
	 */
	async importFile(options: Parameters<MediaManager["readAndSave"]>[0]): Promise<MediaAsset | null> {
		const done = beginPageWork();
		try {
			return await this.readAndSave(options);
		} finally {
			done();
		}
	}

	private async readAndSave({ session, file, processed: reading, name, words, credit, ratchetFps = true, stagedIds, importedFrom, reuseConversion = false, namesProject, onFailure, quiet, onUpload, cancel }: {
		session: MediaImportSession;
		file: MediaFile;
		/** `file` already being read (see importFiles). */
		processed?: Promise<ProcessedMediaAsset | null>;
		name?: string;
		words?: MediaAsset["words"];
		/** The licence and credit of a sound found online, kept with the media item. */
		credit?: MediaAsset["credit"];
		ratchetFps?: boolean;
		stagedIds?: string[];
		/** The file the asset comes from, when the caller knows it better than `file` (an agent's path). */
		importedFrom?: ImportedFile;
		/**
		 * Answer with the asset already in Media when it stores the same conversion of `file` (see
		 * adoptEarlierConversion), instead of adding a second one. Only for a caller that treats an asset
		 * that was in Media before as reused: one that takes the answer for new would remove it on Undo.
		 */
		reuseConversion?: boolean;
		/** See addMediaAsset. */
		namesProject?: boolean;
		/** Why `file` was not imported (see processMediaFile); only when it is read here, not with `processed`. */
		onFailure?: (reason: string, video?: UndecodableVideoDetails) => void;
		/** No error toast for a failure read here: the caller sums its batch up (see processMediaFile). */
		quiet?: boolean;
		/** Reports the file's bytes as they are uploaded (not for a staged file). */
		onUpload?: UploadProgress;
		/** See addMediaAsset. */
		cancel?: AbortSignal;
	}): Promise<MediaAsset | null> {
		const { projectId, signal } = session;
		if (!this.isCurrentImport(session)) {
			void reading?.then((processed) => processed && releaseMediaAssetUrls(processed), () => {});
			return null;
		}
		const processed = await (reading ?? processMediaFile({ file, signal, onFailure, quiet }));
		if (!processed) return null;
		if (!this.isCurrentImport(session)) {
			releaseMediaAssetUrls(processed);
			return null;
		}
		if (reuseConversion) {
			const earlier = await this.adoptEarlierConversion({ session, processed });
			if (earlier || !this.isCurrentImport(session)) {
				releaseMediaAssetUrls(processed);
				return earlier ?? null;
			}
		}
		// Read like a stored one, so its page is a web link and its texts are not too long.
		const kept = readMediaCredit(credit);
		const light = lightVersionOf(file);
		const asset = { ...processed, name: name ?? processed.name, words, ...(importedFrom && { importedFrom }), ...(kept && { credit: kept }), ...(light && { light }) };
		if (!stagedIds) return this.addMediaAsset({ projectId, asset, ratchetFps, namesProject, session, onUpload, cancel });
		const saved = await this.stageMediaAsset({ projectId, asset, namesProject, onId: (id) => stagedIds.push(id) });
		return this.isCurrentImport(session) ? saved : null;
	}

	/**
	 * The asset in Media that already stores `processed`'s conversion, from before a conversion recorded
	 * the file it came from: the same GIF chosen again, which findImportedFile could not tell. It records
	 * that file now, so the next time the GIF is reused without converting it. Only a conversion that
	 * came out byte for byte the same counts.
	 */
	private async adoptEarlierConversion({ session, processed }: { session: MediaImportSession; processed: ProcessedMediaAsset }): Promise<MediaAsset | undefined> {
		const importedFrom = processed.importedFrom;
		if (!importedFrom) return undefined;
		const candidates = this.assets.filter((asset) => !asset.importedFrom && !asset.ephemeral &&
			asset.type === processed.type && asset.file.size === processed.file.size);
		if (candidates.length === 0) return undefined;
		const converted = new Uint8Array(await (await wholeMediaFile(processed.file, session.signal)).arrayBuffer());
		for (const candidate of candidates) {
			const stored = new Uint8Array(await (await wholeMediaFile(candidate.file, session.signal)).arrayBuffer());
			if (!this.isCurrentImport(session)) return undefined;
			if (stored.length !== converted.length || stored.some((byte, index) => byte !== converted[index])) continue;
			const adopted = this.assets.find((asset) => asset.id === candidate.id && !asset.importedFrom);
			if (!adopted) continue;
			const updated = { ...adopted, importedFrom };
			this.assets = this.assets.map((asset) => (asset === adopted ? updated : asset));
			this.notify();
			const projectId = session.projectId;
			void storageService.setMediaImportedFrom({ projectId, id: updated.id, importedFrom })
				.then(() => storageService.promoteMediaAssets({ projectId, ids: [updated.id] }))
				.catch((error) => console.warn("Could not record the file a converted asset came from:", error));
			return updated;
		}
		return undefined;
	}

	/**
	 * `ratchetFps: false` keeps the project frame rate when the media has a higher one (agent
	 * imports: the bundle or the project decides the frame rate, not the footage).
	 */
	async addMediaAsset({
		projectId,
		asset,
		ratchetFps = true,
		namesProject = true,
		session = { projectId, signal: this.editor.project.getSessionSignal() },
		onUpload,
		cancel,
	}: {
		projectId: string;
		asset: Omit<MediaAsset, "id">;
		ratchetFps?: boolean;
		/** Whether a project without a name takes that of this file (see nameAfterMedia); not for a picture a template brings. */
		namesProject?: boolean;
		session?: MediaImportSession;
		/** Reports the file's bytes as they are uploaded. */
		onUpload?: UploadProgress;
		/** The person stopped the import: an upload with `onUpload` ends at once, and the file is left out without an error. */
		cancel?: AbortSignal;
	}): Promise<MediaAsset | null> {
		if (!this.isCurrentImport(session) || session.projectId !== projectId) {
			releaseMediaAssetUrls(asset);
			return null;
		}
		const newAsset: MediaAsset = { ...asset, id: generateUUID() };
		let released = false;
		const release = () => {
			if (released) return;
			released = true;
			releaseMediaAssetUrls(newAsset);
		};
		session.signal.addEventListener("abort", release, { once: true });
		const pending = { binChanged: false };
		this.pendingPublications.set(newAsset.id, pending);

		try {
			await storageService.saveMediaAsset({
				projectId, mediaAsset: newAsset,
				onThumbnailStored: (url) => { newAsset.thumbnailUrl = url; },
				onUpload, cancel,
			});
			if (!this.isCurrentImport(session)) {
				release();
				if (session.signal.aborted) await this.reconcileLatePublication(projectId, newAsset, pending);
				return null;
			}
		} catch (error) {
			release();
			// A failed response can arrive after another tab has seen the saved asset.
			if (!this.isCurrentImport(session) || cancel?.aborted) return null;
			console.error("Failed to save media asset:", error);
			toast.error(storageService.isQuotaExceededError({ error }) ? getBrowserTranslator()("media.storageFull") : getBrowserTranslator()("media.saveFailed"), {
				description: error instanceof Error ? localizeErrorDetail(error.message, getBrowserTranslator()) : undefined,
			});
			return null;
		} finally {
			this.pendingPublications.delete(newAsset.id);
			session.signal.removeEventListener("abort", release);
		}
		if (pending.binChanged) {
			release();
			return null;
		}
		const loaded = this.assets.find(({ id }) => id === newAsset.id);
		if (loaded) release();
		else this.assets = [...this.assets, newAsset];
		const published = loaded ?? newAsset;
		// Stored now: a file removed from the project folder later is missing, as for media read at open.
		this.readFromDisk.add(published.id);
		if (ratchetFps) this.editor.project.ratchetFpsForImportedMedia({ importedAssets: [published] });
		if (namesProject && !published.ephemeral) this.editor.project.nameAfterMedia({ projectId, name: published.name });
		if (!loaded) this.notify();
		return published;
	}

	/** A write accepted before a switch can finish after its project reopens. */
	private async reconcileLatePublication(projectId: string, asset: MediaAsset, pending: { binChanged: boolean }): Promise<void> {
		const session = this.startImport();
		if (session?.projectId !== projectId || pending.binChanged || this.assets.some(({ id }) => id === asset.id)) return;
		const { id } = asset;
		const stored = await storageService.hasStoredMediaAsset({
			projectId, id, signal: AbortSignal.any([session.signal, AbortSignal.timeout(10_000)]),
		}).catch(() => null);
		if (!stored || !this.isCurrentImport(session) || pending.binChanged || this.assets.some((current) => current.id === id)) return;
		this.assets = [...this.assets, {
			...asset,
			url: mediaFileUrl(asset.file),
			thumbnailUrl: asset.thumbnailUrl?.startsWith("blob:") ? undefined : asset.thumbnailUrl,
		}];
		this.readFromDisk.add(id);
		if (this.missing.some(({ id }) => id === asset.id)) {
			this.missing = this.missing.filter(({ id }) => id !== asset.id);
			toast.dismiss(`missing-media-${projectId}`);
			if (this.missing.length) this.reportMissing({ projectId });
		}
		this.notify();
	}

	/**
	 * Removes an asset no clip uses, without an Undo step: for an import the person abandoned (a
	 * voice-over take saved as a WAV instead). An asset that was put on the timeline meanwhile stays.
	 */
	discardUnusedAsset({ projectId, id }: { projectId: string; id: string }): boolean {
		if (!this.editor.project.canImportMedia(projectId) || !this.getAssets().some((asset) => asset.id === id)) return false;
		if (mediaIdsInScenes(this.editor.scenes.getScenes()).has(id)) return false;
		new RemoveMediaAssetCommand({ projectId, assetId: id }).execute();
		return true;
	}

	removeMediaAsset({ projectId, id }: { projectId: string; id: string }): void {
		this.removeMediaAssets({ projectId, ids: [id] });
	}

	removeMediaAssets({
		projectId,
		ids,
	}: {
		projectId: string;
		ids: string[];
	}): void {
		if (!this.editor.project.canImportMedia(projectId)) return;
		const uniqueIds = [...new Set(ids)];
		if (uniqueIds.length === 0) {
			return;
		}
		// Deleting media takes every clip that plays it: not while one of them is locked.
		const scenesBefore = this.editor.scenes.getScenes();
		const locked = lockedClipsUsingMedia(scenesBefore, uniqueIds);
		if (locked > 0) {
			// All or nothing: the menu said what goes, so nothing goes.
			toast.info(getBrowserTranslator()("assets.keptLocked", { count: locked }), { id: LOCKED_CLIPS_TOAST_ID });
			return;
		}
		const clipsBefore = clipsUsingMedia(scenesBefore, uniqueIds);

		const command =
			uniqueIds.length === 1
				? new RemoveMediaAssetCommand({
						projectId,
						assetId: uniqueIds[0],
					})
				: new BatchCommand(
						uniqueIds.map((id) =>
							new RemoveMediaAssetCommand({
								projectId,
								assetId: id,
							}),
						),
					);

		this.editor.command.execute({ command });
		// Said, with Undo at hand: the clips went with the media. Counted again, since only removed clips count.
		const removed = clipsBefore - clipsUsingMedia(this.editor.scenes.getScenes(), uniqueIds);
		if (removed > 0) {
			const t = getBrowserTranslator();
			toast.info(t("assets.removedWithClips", { count: removed }), {
				id: "media-removed",
				action: {
					label: t("shortcuts.action.undo"),
					onClick: () => {
						if (!this.editor.command.undoIfLast(command)) toast.info(t("assets.undoGone"), { id: "media-removed" });
					},
				},
			});
		}
	}

	/**
	 * Loads a project's stored media. Assets added while loading (an import, an agent draft) are
	 * kept: the stored list is merged in front of them. A load superseded by a newer load or a clear
	 * (switching projects) is cancelled and never overwrites the newer assets.
	 *
	 * The media the timeline uses are read first and published as soon as they are in
	 * (`onUsedLoaded`), so the editor can open while the rest of the bin loads. The project's media
	 * count as loaded (`isProjectMediaLoaded`, which agents and exports wait for) only once all are.
	 */
	async loadProjectMedia({ projectId, onUsedLoaded }: { projectId: string; onUsedLoaded?: () => void }): Promise<void> {
		const generation = ++this.loadGeneration;
		this.loadController?.abort();
		const controller = new AbortController();
		this.loadController = controller;
		this.loadedProjectId = null;
		this.missing = [];
		this.readFromDisk = new Set();
		this.isLoading = true;
		// Words written before this load are what it reads from storage.
		this.wordsDuringLoad = null;
		const bin = { projectId, changes: new Map<string, MediaAsset | null>() };
		for (const [id, { asset }] of this.binWrites.get(projectId) ?? []) {
			bin.changes.set(id, asset);
		}
		this.loadingBinChanges = bin;
		this.notify();
		const missing: MediaLoadFailure[] = [];

		// Large projects take a while: show progress so the editor does not look frozen.
		const toastId = `load-media-${projectId}`;
		let lastToast = 0;
		try {
			controller.signal.throwIfAborted();
			const usedIds = mediaIdsInScenes(this.editor.scenes.getScenes());
			const mediaAssets = await storageService.loadAllMediaAssets({
				projectId,
				signal: controller.signal,
				usedIds,
				excludeIds: new Set(bin.changes.keys()),
				first: usedIds,
				onFirstLoaded: (used) => {
					if (generation !== this.loadGeneration) return;
					const live = new Map(this.assets.map((asset) => [asset.id, asset]));
					this.mergeAssets(used.filter(({ id }) => !bin.changes.has(id)).map((asset) => live.get(asset.id) ?? asset));
					this.notify();
					onUsedLoaded?.();
				},
				onProgress: ({ loaded, total }) => {
					// At most ~4 updates a second: re-rendering the toast for every file slows the load itself.
					const now = Date.now();
					if (total < 20 || generation !== this.loadGeneration || (now - lastToast < 250 && loaded < total)) return;
					lastToast = now;
					toast.loading(getBrowserTranslator()("media.loadingProgress", { loaded, total }), { id: toastId });
				},
				onFailed: (failure) => missing.push(failure),
			});
			if (generation !== this.loadGeneration) return;
			for (const { id } of mediaAssets) this.readFromDisk.add(id);
			const live = new Map(this.assets.map((asset) => [asset.id, asset]));
			const unchanged = mediaAssets.filter(({ id }) => !bin.changes.has(id)).map((asset) => live.get(asset.id) ?? asset);
			for (const [id, asset] of bin.changes) {
				if (asset && !live.has(id)) unchanged.push({ ...asset, url: mediaFileUrl(asset.file) });
			}
			this.mergeAssets(unchanged);
			const stored = this.wordsWrittenDuring({ generation, projectId });
			if (stored) this.assets = this.assets.map((asset) => (stored.has(asset.id) ? { ...asset, words: stored.get(asset.id) } : asset));
			this.missing = missing.filter(({ id }) => !bin.changes.has(id) && !live.has(id));
			// Media the timeline uses but storage did not list (its removal reached the disk, the
			// timeline's save did not) is missing too: the project must not open with silent gaps.
			const listed = new Set([...this.assets.map(({ id }) => id), ...this.missing.map(({ id }) => id)]);
			for (const [id, name] of usedMediaNames(this.editor.scenes.getScenes())) {
				if (!listed.has(id) && !bin.changes.has(id)) this.missing.push({ id, name, error: "not in storage" });
			}
			this.loadedProjectId = projectId;
			if (this.missing.length) this.reportMissing({ projectId });
		} catch (error) {
			if (generation === this.loadGeneration) {
				console.error("Failed to load media assets:", error);
				const t = getBrowserTranslator();
				toast.error(t("media.listFailed"), {
					id: `missing-media-${projectId}`,
					duration: Number.POSITIVE_INFINITY,
					action: { label: t("common.retry"), onClick: () => {
						if (this.editor.project.getActiveOrNull()?.metadata.id === projectId && this.loadedProjectId === null && !this.isLoading) void this.loadProjectMedia({ projectId });
					} },
				});
			}
		} finally {
			// The last progress toast is shown in this same task; a plain dismiss would come before it.
			dismissToast(toastId);
			if (this.loadingBinChanges === bin) this.loadingBinChanges = null;
			if (generation === this.loadGeneration) this.wordsDuringLoad = null;
			if (generation === this.loadGeneration) {
				this.isLoading = false;
				this.loadController = null;
				this.notify();
			}
		}
	}

	/** A project created empty in this session has all its media loaded. */
	markProjectMediaLoaded({ projectId }: { projectId: string }): void {
		this.loadedProjectId = projectId;
		this.notify();
	}

	/** True once the project's stored media are loaded (and no newer load is running). */
	isProjectMediaLoaded({ projectId }: { projectId: string }): boolean {
		return !this.isLoading && this.loadedProjectId === projectId;
	}

	/** Stored media of the loaded project that could not be read; empty when all loaded. */
	getMissingMedia(): MediaLoadFailure[] {
		return this.missing;
	}

	/**
	 * Stops reporting `id` missing once no clip uses it (every clip got another file): its toast, Retry
	 * and the agent's readiness no longer name it. Returns what was dropped, for restoreMissing; null
	 * when it is not missing or a clip (a locked one, say) still uses it.
	 */
	forgetMissing({ id }: { id: string }): ForgottenMissing | null {
		const projectId = this.loadedProjectId;
		const failure = this.missing.find((missing) => missing.id === id);
		if (!projectId || !failure || mediaIdsInScenes(this.editor.scenes.getScenes()).has(id)) return null;
		this.missing = this.missing.filter((missing) => missing !== failure);
		this.reportMissingAgain({ projectId });
		this.notify();
		// Not reported the next time the project opens either.
		void storageService.setMediaReplaced({ projectId, id }).catch((error) => console.warn("Could not note the relinked media:", error));
		return { projectId, failure };
	}

	/** Reports media forgetMissing dropped as missing again (on Undo), while its project is the loaded one. */
	restoreMissing({ projectId, failure }: ForgottenMissing): void {
		if (this.loadedProjectId !== projectId || this.missing.some(({ id }) => id === failure.id)) return;
		// Read well since (a Retry that was still reading when the relink dropped it): it is in the bin, not missing.
		if (this.readFromDisk.has(failure.id) && this.assets.some(({ id }) => id === failure.id)) return;
		this.missing = [...this.missing, failure];
		this.reportMissingAgain({ projectId });
		this.notify();
	}

	getMissingReferences(references: { id: string; name: string; requiresUrl?: boolean; types: readonly MediaType[] }[]): MediaLoadFailure[] {
		const byId = new Map(this.assets.map((asset) => [asset.id, asset]));
		const failures = new Map(this.missing.map((failure) => [failure.id, failure]));
		const missing = new Map<string, MediaLoadFailure>();
		for (const { id, name, requiresUrl, types } of references) {
			const asset = byId.get(id);
			if (asset && !types.includes(asset.type)) {
				missing.set(id, { id, name, error: "Media type does not match the timeline reference", unreadable: true });
				continue;
			}
			if (asset?.file && (!requiresUrl || asset.url)) continue;
			missing.set(id, failures.get(id) ?? { id, name, error: "Media file is unavailable" });
		}
		return [...missing.values()];
	}

	/** Reads the missing media again; returns the ones still missing. */
	async retryMissingMedia({ projectId, failures = this.missing }: { projectId: string; failures?: MediaLoadFailure[] }): Promise<MediaLoadFailure[]> {
		const { project } = this.editor;
		if (project.getActiveOrNull()?.metadata.id !== projectId || this.isLoading || failures.length === 0) return this.missing;
		const generation = this.loadGeneration;
		const session = project.getSession();
		const isCurrent = () => generation === this.loadGeneration && session === project.getSession();
		const byId = new Map(this.assets.map((asset) => [asset.id, asset]));
		const pending = new Map<string, MediaRetry>();
		for (const failure of failures) {
			// Export retries library audio through the mixer, with a fresh fetch.
			if (failure.sourceUrl !== undefined) continue;
			const original = byId.get(failure.id);
			if (!failure.unreadable && original?.file && (original.type === "audio" || original.url)) continue;
			const key = `${generation}:${session}:${failure.id}`;
			let read = this.retries.get(key);
			if (!read) {
				read = { original, read: this.readRetry(projectId, failure) };
				this.retries.set(key, read);
			}
			pending.set(key, read);
		}
		if (!pending.size) return this.missing;
		const results = await Promise.all([...pending].map(async ([key, retry]) => ({
			key, retry, result: await retry.read,
		})));
		// An overlapping batch may already have applied a shared read.
		const uncommitted = results.filter(({ key, retry }) => {
			if (this.retries.get(key) !== retry) return false;
			this.retries.delete(key);
			return true;
		});
		if (!isCurrent() || !uncommitted.length) return this.missing;
		const current = new Map(this.assets.map((asset) => [asset.id, asset]));
		const used = mediaIdsInScenes(this.editor.scenes.getScenes());
		const applied = new Set<string>();
		const restored: MediaAsset[] = [];
		const failed: MediaLoadFailure[] = [];
		for (const { retry, result } of uncommitted) {
			const id = "asset" in result ? result.asset.id : result.failure.id;
			if (current.get(id) !== retry.original) continue;
			// Dropped while it was read (every clip got another file, forgetMissing): a failed read is not listed
			// again; a file read well goes back to the bin (an Undo of that relink then leaves it there, see restoreMissing).
			if (!("asset" in result) && !used.has(id) && !this.missing.some((missing) => missing.id === id)) continue;
			applied.add(id);
			if ("asset" in result) {
				restored.push(result.asset);
			} else {
				failed.push(result.failure);
			}
		}
		if (applied.size === 0) return this.missing;
		this.mergeAssets(restored);
		for (const { id } of restored) this.readFromDisk.add(id);
		this.missing = [...this.missing.filter(({ id }) => !applied.has(id)), ...failed];
		toast.dismiss(`missing-media-${projectId}`);
		if (this.missing.length) this.reportMissing({ projectId });
		this.notify();
		return this.missing;
	}

	/**
	 * Looks once whether the open project's stored media files are still on disk, as a video editor marks
	 * media offline. A file gone since it was read is listed missing, as on a reload (its clips lose their
	 * media and the toast offers Retry), and a missing file that is back is read again. Called when the
	 * tab comes back into view, before an export and on Retry, never on a timer. Media whose write is
	 * still under way are left alone. Returns the media missing afterwards.
	 */
	checkStoredMedia({ projectId }: { projectId: string }): Promise<MediaLoadFailure[]> {
		this.storedCheck ??= this.checkStoredMediaNow(projectId).finally(() => { this.storedCheck = null; });
		return this.storedCheck;
	}

	private async checkStoredMediaNow(projectId: string): Promise<MediaLoadFailure[]> {
		const { project } = this.editor;
		if (project.getActiveOrNull()?.metadata.id !== projectId || !this.isProjectMediaLoaded({ projectId })) return this.missing;
		// Nothing read from disk and nothing stored missing: there is nothing to look for.
		if (!this.assets.some(({ id }) => this.readFromDisk.has(id)) && !this.missing.some(({ sourceUrl }) => sourceUrl === undefined)) return this.missing;
		const generation = this.loadGeneration;
		const session = project.getSession();
		const present = await storageService.storedMediaIds({ projectId, signal: AbortSignal.timeout(10_000) });
		if (!present || generation !== this.loadGeneration || session !== project.getSession() || this.isLoading) return this.missing;
		const writing = this.binWrites.get(projectId);
		const gone = this.assets.filter(({ id }) => this.readFromDisk.has(id) && !present.has(id) && !writing?.has(id) && !this.staged.has(id));
		if (gone.length) {
			const ids = new Set(gone.map(({ id }) => id));
			for (const id of ids) this.readFromDisk.delete(id);
			this.assets = this.assets.filter(({ id }) => !ids.has(id));
			this.missing = [
				...this.missing.filter(({ id }) => !ids.has(id)),
				...gone.map(({ id, name, hasAudio }) => ({ id, name, error: "not in storage", ...(hasAudio !== undefined && { hasAudio }) })),
			];
			this.reportMissing({ projectId });
			this.notify();
		}
		const back = this.missing.filter(({ id, sourceUrl }) => sourceUrl === undefined && present.has(id));
		return back.length ? this.retryMissingMedia({ projectId, failures: back }) : this.missing;
	}

	private async readRetry(projectId: string, failure: MediaLoadFailure): MediaRetry["read"] {
		try {
			const asset = await storageService.loadMediaAsset({ projectId, id: failure.id });
			return asset ? { asset } : { failure: { ...failure, error: "not in storage" } };
		} catch (error) {
			return { failure: { ...failure, error: error instanceof Error ? error.message : String(error) } };
		}
	}

	private reportMissingAgain({ projectId }: { projectId: string }): void {
		toast.dismiss(`missing-media-${projectId}`);
		if (this.missing.length) this.reportMissing({ projectId });
	}

	private reportMissing({ projectId }: { projectId: string }): void {
		const count = this.missing.length;
		toast.error(count === 1 ? getBrowserTranslator()("media.loadOneFailed") : getBrowserTranslator()("media.loadManyFailed", { count }), {
			id: `missing-media-${projectId}`,
			description: this.missing.slice(0, 3).map((m) => m.name).join(", ") + (count > 3 ? ", …" : ""),
			duration: Number.POSITIVE_INFINITY,
			action: { label: getBrowserTranslator()("common.retry"), onClick: () => void this.retryMissingMedia({ projectId }) },
		});
	}

	/** Adds assets in front of the current ones; an id already present is replaced, not duplicated. */
	private mergeAssets(assets: MediaAsset[]): void {
		if (assets.length === 0) return;
		const incoming = new Set(assets.map((asset) => asset.id));
		this.assets = [...assets, ...this.assets.filter((asset) => !incoming.has(asset.id))];
	}

	/**
	 * Saves an import to storage without publishing it: it is not in `assets`, so no human edit,
	 * other draft, or history entry can use it until publishStagedMediaAssets. `onId` gets the id
	 * before anything is written, so the caller can always clean up. When saving fails, the partial
	 * file and metadata are removed; if that cleanup fails too, the asset stays staged for
	 * discardStagedMediaAssets to retry, and the error says so.
	 */
	async stageMediaAsset({ projectId, asset, namesProject, onId }: { projectId: string; asset: Omit<MediaAsset, "id">; namesProject?: boolean; onId?: (id: string) => void }): Promise<MediaAsset> {
		const staged: MediaAsset = { ...asset, id: generateUUID() };
		this.staged.set(staged.id, { projectId, asset: staged, namesProject });
		onId?.(staged.id);
		try {
			await storageService.saveMediaAsset({
				projectId, mediaAsset: staged, staged: true,
				onThumbnailStored: (url) => { staged.thumbnailUrl = url; },
			});
			return staged;
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			this.releaseStagedUrls(this.staged.get(staged.id));
			try {
				await storageService.deleteMediaAsset({ projectId, id: staged.id });
				this.staged.delete(staged.id);
			} catch (cleanup) {
				throw new Error(`${message} (partial file not removed: ${cleanup instanceof Error ? cleanup.message : String(cleanup)})`);
			}
			throw error;
		}
	}

	/** Publishes staged imports (the draft that imported them committed). */
	publishStagedMediaAssets({ ids }: { ids: string[] }): void {
		const entries = ids.flatMap((id) => {
			const entry = this.staged.get(id);
			this.staged.delete(id);
			if (!entry?.asset) return [];
			return [{ projectId: entry.projectId, asset: entry.asset, namesProject: entry.namesProject !== false }];
		});
		if (entries.length === 0) return;
		const assets = entries.map((entry) => entry.asset);
		const incoming = new Set(assets.map((asset) => asset.id));
		this.assets = [...this.assets.filter((asset) => !incoming.has(asset.id)), ...assets];
		for (const id of incoming) this.readFromDisk.add(id);
		const first = entries.find((entry) => entry.namesProject && !entry.asset.ephemeral);
		if (first) this.editor.project.nameAfterMedia({ projectId: first.projectId, name: first.asset.name });
		this.notify();
	}

	/**
	 * Clears the staged mark on disk of published imports. Until it lands, a load still includes them
	 * when the saved timeline uses them, so a failure here loses nothing.
	 */
	async promotePublishedMediaAssets({ projectId, ids }: { projectId: string; ids: string[] }): Promise<string | null> {
		try {
			await storageService.promoteMediaAssets({ projectId, ids });
			return null;
		} catch (error) {
			return error instanceof Error ? error.message : String(error);
		}
	}

	/**
	 * Takes just-published imports back to staged, for a commit that threw in the same task as
	 * publishStagedMediaAssets (so nothing can have used them yet).
	 */
	unpublishMediaAssets({ projectId, ids }: { projectId: string; ids: string[] }): void {
		const back = new Set(ids);
		if (back.size === 0) return;
		for (const asset of this.assets) {
			if (!back.has(asset.id)) continue;
			this.staged.set(asset.id, { projectId, asset });
		}
		this.assets = this.assets.filter((asset) => !back.has(asset.id));
		this.notify();
	}

	/**
	 * Deletes staged (never published) imports from storage. Published or unknown ids are never
	 * deleted here: they are reported as failed and left alone.
	 */
	async discardStagedMediaAssets({ ids }: { ids: string[] }): Promise<DiscardResult> {
		const result: DiscardResult = { removed: [], failed: [] };
		await Promise.all([...new Set(ids)].map(async (id) => {
			const entry = this.staged.get(id);
			if (!entry) {
				if (this.assets.some((asset) => asset.id === id)) result.failed.push({ id, error: "published; kept" });
				else result.removed.push(id); // already cleaned up when its save failed
				return;
			}
			this.releaseStagedUrls(entry);
			try {
				await storageService.deleteMediaAsset({ projectId: entry.projectId, id });
				this.staged.delete(id);
				result.removed.push(id);
			} catch (error) {
				result.failed.push({ id, error: error instanceof Error ? error.message : String(error) });
			}
		}));
		return result;
	}

	private releaseStagedUrls(entry: { asset: MediaAsset | null } | undefined): void {
		if (!entry?.asset) return;
		releaseMediaAssetUrls(entry.asset);
		entry.asset = null;
	}

	async clearProjectMedia({ projectId }: { projectId: string }): Promise<void> {
		waveformCache.clearAll();

		this.assets.forEach(releaseMediaAssetUrls);

		const mediaIds = this.assets.map((asset) => asset.id);
		this.assets = [];
		this.notify();

		try {
			await Promise.all(
				mediaIds.map((id) =>
					storageService.deleteMediaAsset({ projectId, id }),
				),
			);
		} catch (error) {
			console.error("Failed to clear media assets from storage:", error);
		}
	}

	clearAllAssets(): void {
		this.thumbnails.clear();
		this.failedThumbnails = new WeakSet<MediaFile>();
		this.loadGeneration++;
		this.loadController?.abort();
		this.loadController = null;
		this.loadingBinChanges = null;
		this.wordsDuringLoad = null;
		this.loadedProjectId = null;
		this.missing = [];
		this.isLoading = false;
		waveformCache.clearAll();
		forgetSharedReads();
		// Parsed 3D models keep their geometry and textures until released, and Lottie players their animation;
		// none loads before its tools do.
		loadedModelTools()?.releaseModels();
		releaseSpacePictures();
		loadedLottieTools()?.releaseLotties();

		this.assets.forEach(releaseMediaAssetUrls);
		for (const entry of this.staged.values()) this.releaseStagedUrls(entry);

		this.assets = [];
		this.notify();
	}

	/** Words written to storage during the load `generation` of a project's media, if any (see storedMediaWords). */
	private wordsWrittenDuring({ generation, projectId }: { generation: number; projectId: string }): Map<string, MediaAsset["words"]> | null {
		const during = this.wordsDuringLoad;
		return during?.generation === generation && during.projectId === projectId ? during.words : null;
	}

	/**
	 * Words of a project's media that were written to storage by other work than the editor's own edits
	 * (a draft putting back words it had stored): the project, when open, shows them too, also when its
	 * media are still loading and may have read the earlier words.
	 */
	storedMediaWords({ projectId, id, words }: { projectId: string; id: string; words: MediaAsset["words"] }): void {
		if (this.editor.project.getActiveOrNull()?.metadata.id !== projectId) return;
		if (this.isLoading) {
			const generation = this.loadGeneration;
			if (this.wordsDuringLoad?.generation !== generation) this.wordsDuringLoad = { generation, projectId, words: new Map() };
			this.wordsDuringLoad.words.set(id, words);
		}
		this.setMediaWords({ id, words });
	}

	/** Sets the spoken words of a project media file in the editor (stored by storageService.setMediaWords). */
	setMediaWords({ id, words }: { id: string; words: import("@/media/words").SourceWord[] | undefined }): void {
		// Newer words than ones put back during the load running now: the load ends with these.
		if (this.isLoading && this.wordsDuringLoad?.generation === this.loadGeneration && this.wordsDuringLoad.words.has(id)) {
			this.wordsDuringLoad.words.set(id, words);
		}
		if (!this.assets.some((asset) => asset.id === id)) return;
		this.assets = this.assets.map((asset) => (asset.id === id ? { ...asset, words } : asset));
		this.notify();
	}

	/** Sets the beats of a project media file in the editor (stored by storageService.setMediaBeats). */
	setMediaBeats({ id, beats }: { id: string; beats: MediaAsset["beats"] }): void {
		if (!this.assets.some((asset) => asset.id === id)) return;
		this.assets = this.assets.map((asset) => (asset.id === id ? { ...asset, beats } : asset));
		this.notify();
	}

	/** The audio track a media file is heard on, as stored by storageService.setMediaAudioTrack (its words and beats go). */
	setMediaAudioTrack({ id, track, tracks }: { id: string; track: number; tracks: number }): void {
		if (!this.assets.some((asset) => asset.id === id)) return;
		this.assets = this.assets.map((asset) => {
			if (asset.id !== id) return asset;
			const { words: _words, beats: _beats, audioTrack: _track, audioTracks: _tracks, ...rest } = asset;
			return { ...rest, ...(track > 0 && { audioTrack: track }), ...(tracks > 1 && { audioTracks: tracks }) };
		});
		this.notify();
	}

	/** Marks the full quality of a light video as wanted again, or stopped, here and in the stored project. */
	setMediaLight({ projectId, id, light }: { projectId: string; id: string; light: LightVersion }): void {
		if (!this.assets.some((asset) => asset.id === id && asset.light)) return;
		this.assets = this.assets.map((asset) => (asset.id === id ? { ...asset, light } : asset));
		this.notify();
		void storageService.setMediaLight({ projectId, id, light }).catch((error) => console.warn("Could not store the mark of a light video:", error));
	}

	/** Shows `asset` in the place of the one with its id: its file was replaced in the stored project (see full-versions). */
	replaceAsset({ projectId, asset }: { projectId: string; asset: MediaAsset }): void {
		const old = this.assets.find(({ id }) => id === asset.id);
		if (!old || this.editor.project.getActiveOrNull()?.metadata.id !== projectId) return;
		this.assets = this.assets.map((each) => (each === old ? asset : each));
		this.readFromDisk.add(asset.id);
		this.notify();
		if (old.url !== asset.url) releaseMediaAssetUrls({ url: old.url, ...(old.thumbnailUrl !== asset.thumbnailUrl && { thumbnailUrl: old.thumbnailUrl }) });
	}

	getAssets(): MediaAsset[] {
		return this.assets;
	}

	/** The asset with this id, also one a draft imported that is not applied yet (it is in no list until then). */
	findAsset(id: string): MediaAsset | undefined {
		return this.assets.find((asset) => asset.id === id) ?? this.staged.get(id)?.asset ?? undefined;
	}

	setAssets({ assets }: { assets: MediaAsset[] }): void {
		this.assets = assets;
		this.notify();
	}

	isLoadingMedia(): boolean {
		return this.isLoading;
	}

	subscribe(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	private notify(): void {
		this.listeners.forEach((fn) => {
			fn();
		});
	}
}
