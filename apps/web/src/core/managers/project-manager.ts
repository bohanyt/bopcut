import { localizeErrorDetail } from "@/i18n/error-details";
import { getBrowserTranslator } from "@/i18n/browser";
import { completeProjectSettings } from "@/project/settings-defaults";
import { sameValue } from "@/sync/ops";
import type { EditorCore } from "@/core";
import type {
	ProjectMode,
	TCanvasSize,
	TProject,
	TProjectMetadata,
	TProjectSettings,
	TTimelineViewState,
} from "@/project/types";
import type { ExportOptions, ExportResult, ExportState } from "@/export";
import { getExportFailure } from "@/export/failure";
import { releaseExportFile } from "@/export/output-file";
import { storageService } from "@/services/storage/service";
import { ProjectSaveConflict, SYNC_RELOAD, type ProjectSaveRevision } from "@/services/storage/disk-adapter";
import { toast } from "sonner";
import { generateUUID } from "@/utils/id";
import { UpdateProjectSettingsCommand } from "@/commands/project";
import { previewCanvasSize } from "@/canvas/sizes";
import { buildNewProject } from "@/project/create";
import { pageEditorStyle, ripplesMainByDefault } from "@/editor/editor-style";
import { useTimelineStore } from "@/timeline/timeline-store";
import { getProjectDurationFromScenes } from "@/timeline/scenes";
import { buildScene } from "@/services/renderer/scene-builder";
import { CanvasRenderer } from "@/services/renderer/canvas-renderer";
import { holdMediaUrls } from "@/media/url-release";
import { loadedModelTools } from "@/model3d/graphics";
import { releaseSpacePictures } from "@/space3d/pictures";
import { loadedLottieTools } from "@/lottie/lottie-tools";
import { FONT_WAIT_MS, loadFontsChecked } from "@/fonts/google-fonts";
import { DEFAULTS } from "@/timeline/defaults";
import { getElementFonts, getFontsForElements } from "@/timeline/element-utils";
import { drawnLutIds } from "@/timeline/element-media";
import { drawsMedia } from "@/timeline/visual-tracks";
import { ProjectNotFoundError } from "@/project/not-found";
import { waitAtMost } from "@/utils/abort";
import type { TScene } from "@/timeline/types";
import { mixCanvas, mixOf } from "@/timeline/mixes";
import { frameRateToFloat, getRaisedProjectFpsForImportedMedia } from "@/fps/utils";
import type { MediaAsset } from "@/media/types";
import { mediaIdsInScenes } from "./media-manager";
import { projectList } from "@/project/project-list";
import { releaseTextScratch } from "@/text/draw-styled";
import { isPlainPicture } from "@/project/plain-picture";
import { firstFrameElements, rememberThumbnailKey, savedThumbnailKey, thumbnailKey } from "@/project/thumbnail-key";

/** The longest name a project takes from its first media (a file name can be much longer). */
const MAX_AUTO_NAME = 80;
/** How long a thumbnail drawn after Exit may take before it is given up. */
const THUMBNAIL_AFTER_CLOSE_MS = 30_000;
/**
 * How long opening a project waits for the fonts its text uses, after its media: usually enough for
 * fonts the browser has cached, so the first frame does not flash a fallback font. A slow or blocked
 * font server holds the editor no longer than this; text is drawn again when its font arrives.
 */
export const OPEN_FONT_WAIT_MS = 500;

export interface MigrationState {
	isMigrating: boolean;
	fromVersion: number | null;
	toVersion: number | null;
	projectName: string | null;
}

/** The metadata with this mode, or without one (null). */
const withMode = ({ mode: _previous, ...rest }: TProjectMetadata, mode: ProjectMode | null): TProjectMetadata => (mode ? { ...rest, mode } : rest);

export class ProjectManager {
	private active: TProject | null = null;
	/** Identifies the explicit frame-rate edit currently applied by history. */
	private fpsEditRevision: symbol | undefined;
	private isLoading = true;
	/**
	 * Changes whenever another project is opened, created or closed (not when the open project's
	 * settings change), so async work can tell it still runs in the project session it started in.
	 */
	private session = 0;
	private sessionController = new AbortController();
	/** Bumped by every loadProject: a load that is no longer the newest one stops before it installs. */
	private loadSequence = 0;
	/** The load that put the open project in the editor and is still loading its media, or null. */
	private installing: number | null = null;
	/** Projects being deleted, and deleted, in this editor: a load that began before the delete does not open them. */
	private deleting = new Set<string>();
	private deleted = new Set<string>();
	/** Renames of stored projects still being written: a load of that project waits for them. */
	private renames = new Map<string, Promise<unknown>>();
	private openingLoads = 0;
	private invalidProjectIds = new Set<string>();
	private storageMigrationPromise: Promise<void> | null = null;
	private listeners = new Set<() => void>();
	private migrationState: MigrationState = {
		isMigrating: false,
		fromVersion: null,
		toVersion: null,
		projectName: null,
	};
	private exportState: ExportState = {
		isExporting: false,
		progress: 0,
		result: null,
	};
	private exportController: AbortController | null = null;
	private exportTarget: { session: number; sceneId?: string } | null = null;
	/** Per project: a newer thumbnail of the same project wins, another project's does not cancel it. */
	private thumbnailGenerations = new Map<string, number>();
	private thumbnailUploads = new Map<string, Promise<void>>();
	/** Projects whose card was saved in this page session: a later picture missing a medium does not replace it. */
	private cardsSaved = new Set<string>();
	/** A first card is being drawn (see drawFirstCard), and how often each project's was tried. */
	private firstCard = false;
	private firstCardTries = new Map<string, number>();

	private fontScenes: TScene[] | null = null;

	constructor(private editor: EditorCore) {
		// Text added while the project is open (a draft, a style preset, a subtitle import) can bring a
		// font the project did not use when it opened: load it now, not on the next reopen.
		editor.scenes.subscribe(() => {
			const scenes = editor.scenes.getScenes();
			if (scenes === this.fontScenes) return;
			this.fontScenes = scenes;
			this.loadSceneFonts(scenes).catch((error) => console.error("Failed to load fonts:", error));
		});
	}

	/**
	 * Loads the font faces the scenes' text uses (shared with loads already running), and only those. Whether
	 * every one of them is in (false: some text draws in a fallback).
	 */
	loadSceneFonts(scenes: TScene[] = this.editor.scenes.getScenes()): Promise<boolean> {
		if (typeof document === "undefined") return Promise.resolve(true);
		return loadFontsChecked({ fonts: scenes.flatMap((scene) => getElementFonts({ tracks: scene.tracks })) });
	}

	private async ensureStorageMigrations(): Promise<void> {
		if (this.storageMigrationPromise) {
			await this.storageMigrationPromise;
			return;
		}

		this.storageMigrationPromise = storageService.ensureMigrations();

		await this.storageMigrationPromise;
	}

	/** `autoNamed`: `name` is the placeholder a new project gets, and its first media renames it (nameAfterMedia). */
	async createNewProject({ name, mode, autoNamed, canvasSize }: { name: string; mode?: ProjectMode; autoNamed?: boolean; canvasSize?: TCanvasSize }): Promise<string> {
		const take = this.editor.voiceOver.finishForNavigation();
		if (take) await take;
		// Someone who turned ripple editing on for every track keeps that.
		const ripplesMain = mode === "editing" && ripplesMainByDefault(pageEditorStyle()) && !useTimelineStore.getState().rippleEditingEnabled;
		const newProject = buildNewProject({ name, mode, autoNamed, ripplesMain, canvasSize });

		this.advanceSession();
		this.supersedeLoads();
		// Opened before the editor's project changes: the open project's unsaved edits are kept (see SaveManager.open).
		// Nothing is written for the new project until its first write below is done.
		const saveSession = this.editor.save.open({ projectId: newProject.metadata.id, session: this.session, name, savedAt: null, loading: true, storageRevision: "new" });
		this.active = newProject;
		this.notify();

		this.editor.media.clearAllAssets();
		this.editor.media.markProjectMediaLoaded({ projectId: newProject.metadata.id });
		this.editor.scenes.initializeScenes({
			scenes: newProject.scenes,
			currentSceneId: newProject.currentSceneId,
		});

		try {
			await storageService.saveProject({ project: newProject, saveRevision: saveSession.storageRevision });
			this.updateMetadata(newProject);
			saveSession.savedAt = new Date();

			return newProject.metadata.id;
		} catch (error) {
			toast.error(getBrowserTranslator()("projects.saveNewFailed"));
			// Not on disk: the project counts as unsaved (not ready for the agent) and autosave retries.
			saveSession.markDirty({ force: true });
			throw error;
		} finally {
			saveSession.markReady();
		}
	}

	async loadForRender(id: string, loadingMedia: () => Promise<void>, { skipFonts = false }: { skipFonts?: boolean } = {}) {
		if (!this.editor.renderOnly || this.active) throw new Error("This page cannot load a render job.");
		const loaded = await storageService.loadProject({ id, readOnly: true });
		if (!loaded || loaded.project.metadata.id !== id) throw new Error("The saved project was not found.");
		this.active = loaded.project;
		this.editor.scenes.initializeScenes({ scenes: this.active.scenes, currentSceneId: this.active.currentSceneId });
		await loadingMedia();
		await this.editor.media.loadProjectMedia({ projectId: id });
		if (!this.editor.media.isProjectMediaLoaded({ projectId: id })) throw new Error("Could not load the project's media.");
		if (!skipFonts) await this.loadProjectFonts(this.active);
		this.isLoading = false;
	}

	private loadProjectFonts(project: TProject) {
		return this.loadSceneFonts(project.scenes ?? []).catch((error) => console.error("Failed to load fonts:", error));
	}

	/**
	 * Opens a project (again): reads it, then installs it as a new session. While any open is under way
	 * the project is `isOpening()`, also before the read is done and when the project is already the
	 * active one (a project made on the home page is opened again by the editor page): an agent waiting
	 * for the editor to be ready must not start a draft in the session this open is about to replace.
	 */
	async loadProject(options: { id: string; discardConflict?: () => boolean }): Promise<void> {
		this.openingLoads++;
		this.notify();
		try {
			await this.openProject(options);
		} finally {
			this.openingLoads--;
			this.notify();
		}
	}

	/** True while a `loadProject` call has not finished. */
	isOpening(): boolean {
		return this.openingLoads > 0;
	}

	private async openProject({ id, discardConflict }: { id: string; discardConflict?: () => boolean }): Promise<void> {
		const take = this.editor.voiceOver.finishForNavigation();
		if (take) await take;
		if (!projectList.isListed()) {
			this.isLoading = true;
			this.notify();
		}

		const load = ++this.loadSequence;
		const superseded = () => load !== this.loadSequence;
		// Deleted earlier, it can be back since (its project file was opened): the read says whether it is there.
		this.deleted.delete(id);
		// The next project is read before anything of the open one changes: if reading fails, the open
		// project stays as it was (timeline, media, saving).
		let result: Awaited<ReturnType<typeof storageService.loadProject>>;
		try {
			const attempts = 5;
			for (let attempt = 1; ; attempt++) {
				this.assertOpenable(id);
				// A rename being written: the copy read below has the new name, and the next saves keep it.
				const rename = this.renames.get(id);
				if (rename) {
					let timer: ReturnType<typeof setTimeout> | undefined;
					const done = await Promise.race([
						rename.then(() => true, () => true),
						new Promise<boolean>((resolve) => {
							timer = setTimeout(() => resolve(false), 15000);
						}),
					]);
					clearTimeout(timer);
					if (superseded()) return;
					if (!done) throw new Error("A rename of this project is still being saved; try again in a moment");
				}
				// Changes of this project that are not on disk yet (it is open, or was closed a moment ago)
				// are written first, so the read below has them.
				if (!discardConflict) {
					const unsaved = await this.editor.save.settleProject(id);
					if (superseded()) return;
					if (unsaved) throw new Error(`Earlier changes of this project are not saved yet: ${unsaved}`);
					if (this.editor.save.hasUnsavedChangesOf(id)) {
						// Edited while it was being written: write that too.
						if (attempt === attempts) throw new Error("The project kept changing while it was reopened");
						continue;
					}
				}
				// Every edit counted so far is on disk now. One counted after this mark can be missing from
				// what is read (even if it is saved by the time the read returns): then it is read again.
				const mark = this.editor.save.editsOf(id);
				await this.ensureStorageMigrations();
				result = await storageService.loadProject({ id });
				if (!result) {
					throw new ProjectNotFoundError(id);
				}
				if (superseded()) return; // a newer load started meanwhile and takes over
				this.assertOpenable(id);
				if (discardConflict) {
					await waitAtMost(this.loadProjectFonts(result.project), OPEN_FONT_WAIT_MS);
					if (superseded()) return;
					this.assertOpenable(id);
					if (this.editor.save.editsOf(id) !== mark || !discardConflict()) {
						throw new Error("The project changed before local edits could be discarded");
					}
					break;
				}
				if (this.editor.save.editsOf(id) === mark) break;
				if (attempt === attempts) throw new Error("The project kept changing while it was reopened");
			}
		} catch (error) {
			console.error("Failed to load project:", error);
			// The open project (if any) stays; loading ends unless another load is still installing.
			if (!superseded() && this.installing === null && this.isLoading) {
				this.isLoading = false;
				this.notify();
			}
			throw error;
		}

		const project = result.project;
		this.advanceSession();
		// Opened before the editor's project changes: the open project's unsaved edits are taken now and
		// written in the background (see SaveManager.open). The new session saves nothing but forced
		// edits until this load is done.
		const saveSession = this.editor.save.open({ projectId: id, session: this.session, name: project.metadata.name, savedAt: project.metadata.updatedAt, loading: true, storageRevision: result.storageRevision });
		this.installing = load;
		this.isLoading = true;
		this.editor.media.clearAllAssets();
		this.editor.scenes.clearScenes();
		// After every await below: another project may have replaced this one; then nothing more of this
		// load runs against it.
		const installed = this.session;
		const replaced = () => this.session !== installed;

		try {
			this.active = project;
			this.notify();

			if (project.scenes && project.scenes.length > 0) {
				this.editor.scenes.initializeScenes({
					scenes: project.scenes,
					currentSceneId: project.currentSceneId,
				});
			}

			// Fonts load alongside the media: the scenes are known already.
			const fonts = discardConflict ? undefined : this.loadProjectFonts(project);
			// The editor opens once the timeline's media are in; the rest of the bin goes on loading.
			await new Promise<void>((resolve) => {
				void this.editor.media.loadProjectMedia({ projectId: id, onUsedLoaded: resolve }).finally(resolve);
			});
			if (replaced()) return;

			// A slow or blocked font server does not hold the editor: text drawn with a fallback font is
			// drawn again when its font arrives.
			if (fonts) await waitAtMost(fonts, OPEN_FONT_WAIT_MS);

			if (replaced()) return;

		} catch (error) {
			console.error("Failed to load project:", error);
			throw error;
		} finally {
			// This load owns its session: it is ready now (a no-op once another project replaced it).
			saveSession.markReady();
			if (this.installing === load) {
				this.installing = null;
				this.isLoading = false;
				this.notify();
			}
		}
	}

	/** Writes the open project to storage now; false when it failed (a toast reports it). */
	async saveCurrentProject(): Promise<boolean> {
		return this.editor.save.flush();
	}

	/**
	 * The open project as it is in the editor now (its scenes from the editor), for writing it; null
	 * when none is open or its scenes are not in the editor (never write an empty timeline over it).
	 */
	snapshotActive(): TProject | null {
		const active = this.active;
		if (!active) return null;
		const scenes = this.editor.scenes.getScenes();
		if (scenes.length === 0 && (active.scenes?.length ?? 0) > 0) {
			console.error(`Not saved: the scenes of ${active.metadata.name} are not in the editor`);
			return null;
		}
		return {
			...active,
			scenes,
			metadata: {
				...active.metadata,
				duration: getProjectDurationFromScenes({ scenes }),
				updatedAt: new Date(),
			},
		};
	}

	/**
	 * Writes a project (see snapshotActive) to storage. Returns null on success, else the error.
	 *
	 * The active project object is not replaced: every editor component that reads it would
	 * re-render (seconds on a large project) although nothing it shows changed. Only the project
	 * list, which the editor does not show, gets the new metadata.
	 */
	async persistProject(project: TProject, saveRevision?: ProjectSaveRevision, { keepalive = false }: { keepalive?: boolean } = {}): Promise<string | ProjectSaveConflict | null> {
		try {
			await storageService.saveProject({ project, saveRevision, keepalive });
			// Renamed elsewhere while this write was on its way: the rename event came before its answer.
			if (saveRevision && this.active?.metadata.id === project.metadata.id) this.followRenamedCopy(project.metadata.id, saveRevision);
			const thumbnail = this.savedProjects.find(({ id }) => id === project.metadata.id)?.thumbnail;
			this.updateSavedMetadata({ ...project.metadata, thumbnail: thumbnail ?? project.metadata.thumbnail });
			if (this.active?.metadata.id === project.metadata.id && !keepalive) void this.drawFirstCard();
			// A project no longer in the editor (written after it closed): the project list shows it, so it
			// hears about it. The open one is not notified (see above).
			if (this.active?.metadata.id !== project.metadata.id) this.notify();
			return null;
		} catch (error) {
			// Live sync reads the project again first: not a failure (see SaveSession).
			if (!(error instanceof Error && error.message === SYNC_RELOAD)) console.error("Failed to save project:", error);
			if (error instanceof ProjectSaveConflict) return error;
			return error instanceof Error ? error.message : String(error);
		}
	}

	async persistNavigation(project: TProject): Promise<string | null> {
		try {
			await storageService.saveProjectNavigation({
				id: project.metadata.id,
				navigation: { currentSceneId: project.currentSceneId, timelineViewState: project.timelineViewState },
			});
			return null;
		} catch (error) {
			console.error("Failed to save project navigation:", error);
			return error instanceof Error ? error.message : String(error);
		}
	}

	async export({
		options,
		retryResult,
		restoreMissingMedia = false,
	}: {
		options: ExportOptions;
		retryResult?: ExportResult;
		restoreMissingMedia?: boolean;
	}): Promise<ExportResult> {
		if (this.exportController) {
			return { success: false, error: "Another export is running; try again when it finishes", issue: { kind: "alreadyRunning" } };
		}
		const session = this.session;
		const isCurrentRetry = () => this.exportState.result === retryResult && this.exportTarget?.session === session;
		if (retryResult) {
			if (!isCurrentRetry()) return { success: false, cancelled: true };
			const projectId = this.active?.metadata.id;
			if (restoreMissingMedia && projectId && retryResult.missingMedia?.length) {
				await this.editor.media.retryMissingMedia({ projectId, failures: retryResult.missingMedia });
				if (!isCurrentRetry()) return { success: false, cancelled: true };
			}
		}
		const sceneId = retryResult
			? this.exportTarget?.sceneId
			: options.sceneId ?? this.editor.scenes.getCompoundPath()[0]?.sceneId;
		const target = { session, sceneId };
		this.exportTarget = target;
		const controller = new AbortController();
		this.exportController = controller;
		this.exportState = { isExporting: true, progress: 0, result: null };

		let result: ExportResult;
		try {
			this.notify();
			if (this.exportTarget !== target) {
				result = { success: false, cancelled: true };
			} else {
				result = await this.editor.renderer.exportProject({
					options: { ...options, sceneId },
					signal: controller.signal,
					onProgress: ({ progress, frame }) => {
						if (this.exportTarget !== target) return;
						// The first encoded frame ends the stages before the frames, also at 0% (an export without audio).
						const firstFrame = frame !== undefined && !this.exportState.encoding;
						// The panel shows whole percents: the editor hears one change per percent, not one per encoded frame.
						if (!firstFrame && Math.floor(progress * 100) === Math.floor(this.exportState.progress * 100)) return;
						this.exportState = firstFrame
							? { ...this.exportState, progress, stage: undefined, encoding: true }
							: { ...this.exportState, progress };
						this.notify();
					},
					// Checking videos, measuring loudness and the like show under the bar: a few changes per export.
					onStage: (stage) => {
						if (this.exportTarget !== target) return;
						this.exportState = { ...this.exportState, stage };
						this.notify();
					},
				});
			}
		} catch (error) {
			result = getExportFailure(error);
		} finally {
			this.exportController = null;
		}

		if (this.exportTarget !== target) {
			// Cancelled meanwhile: nobody takes the video.
			releaseExportFile({ file: result.file });
			return { success: false, cancelled: true };
		}
		if (result.cancelled) {
			// Stopped (Cancel, an agent's cancel, a closed project): nothing failed, so nothing is kept to show.
			this.resetExportState();
			this.notify();
			return result;
		}
		this.exportState = {
			isExporting: false,
			progress: this.exportState.progress,
			result,
		};
		this.notify();

		return result;
	}

	cancelExport(): void {
		this.exportController?.abort();
	}

	clearExportState(): void {
		this.resetExportState();
		this.notify();
	}

	private resetExportState(): void {
		this.exportTarget = null;
		this.exportState = { isExporting: false, progress: 0, result: null };
	}

	getExportState(): ExportState {
		return this.exportState;
	}

	async deleteProjects({ ids }: { ids: string[] }): Promise<void> {
		const uniqueIds = Array.from(new Set(ids));
		if (uniqueIds.length === 0) return;

		for (const id of uniqueIds) this.deleting.add(id);
		try {
			const outcomes = await Promise.all(
				uniqueIds.map(async (id): Promise<{ id: string; error: string | null }> => {
					// No write of the project may land after the delete (it would bring it back): its writes are
					// held, and one in progress is waited for.
					if (!(await this.editor.save.holdProject(id))) {
						this.editor.save.releaseProject(id);
						return { id, error: "a save of it is still running; try again in a moment" };
					}
					try {
						// The project first: if it cannot be deleted, its media stay, so nothing it uses is lost.
						await storageService.deleteProject({ id });
					} catch (error) {
						// Not deleted: its saving goes on.
						this.editor.save.releaseProject(id);
						return { id, error: error instanceof Error ? error.message : String(error) };
					}
					// The storage delete removed the media too.
					this.deleted.add(id);
					this.editor.save.discardProject(id);
					return { id, error: null };
				}),
			);

			const deletedIds = new Set(outcomes.filter((outcome) => outcome.error === null).map((outcome) => outcome.id));
			projectList.removeProjects(deletedIds);
			if (this.active && deletedIds.has(this.active.metadata.id)) {
				this.advanceSession();
				this.active = null;
				this.editor.media.clearAllAssets();
				this.editor.scenes.clearScenes();
				releaseTextScratch();
			}
			this.notify();

			const failed = outcomes.filter((outcome) => outcome.error !== null);
			if (failed.length > 0) {
				console.error("Failed to delete projects:", failed);
				toast.error(failed.length === 1 ? getBrowserTranslator()("projects.deleteFailed") : getBrowserTranslator()("projects.deleteManyFailed", { count: failed.length }), { description: failed[0].error ? localizeErrorDetail(failed[0].error, getBrowserTranslator()) : undefined });
			}
		} finally {
			for (const id of uniqueIds) this.deleting.delete(id);
		}
	}

	closeProject(): void {
		this.advanceSession();
		// A load still reading or loading media does not put its project in place after the close.
		this.supersedeLoads();
		// Unsaved edits are taken now and written in the background.
		this.editor.save.closeCurrent();
		if (this.active) storageService.forgetMediaManifest({ projectId: this.active.metadata.id });
		this.active = null;
		this.notify();

		this.editor.media.clearAllAssets();
		this.editor.scenes.clearScenes();
		// Shadowed text's kept scratch surfaces (up to ~33 MB) are let go; the next shadowed draw makes them again.
		releaseTextScratch();
	}

	async renameProject({
		id,
		name,
	}: {
		id: string;
		name: string;
	}): Promise<void> {
		try {
			// The open project: renamed in the editor and saved by its session (its timeline is newer
			// than the stored one).
			if (this.renameActive({ id, name })) {
				if (!(await this.editor.save.flush())) toast.error(getBrowserTranslator()("projects.renameUnsaved"), { description: localizeErrorDetail(this.editor.save.getLastError(id) ?? "", getBrowserTranslator()) || getBrowserTranslator()("projects.retrySave") });
				return;
			}
			// Changes of a project closed a moment ago are written first: a retry of its last write after
			// the rename would bring the old name back.
			const unsaved = await this.editor.save.settleProject(id);
			if (unsaved) throw new Error(`Earlier changes of this project are not saved yet: ${unsaved}`);
			// Renamed on the stored copy as it is when written: a write in between is read again, so the
			// rename never puts an older timeline back. A load of the project waits for it.
			const renaming = storageService.renameProject({ id, name });
			this.renames.set(id, renaming);
			const metadata = await renaming.finally(() => {
				if (this.renames.get(id) === renaming) this.renames.delete(id);
			});
			if (!metadata) {
				toast.error(getBrowserTranslator()("projects.notFound"), {
					description: getBrowserTranslator()("common.tryAgain"),
				});
				return;
			}
			this.updateSavedMetadata(metadata);
			this.notify();
			// Opened meanwhile (from before the rename): renamed in the editor too, so its saves keep it.
			this.renameActive({ id, name });
		} catch (error) {
			console.error("Failed to rename project:", error);
			toast.error(getBrowserTranslator()("projects.renameFailed"), {
				description:
					error instanceof Error ? localizeErrorDetail(error.message, getBrowserTranslator()) : getBrowserTranslator()("common.tryAgain"),
			});
		}
	}

	/**
	 * The open project was renamed on disk (another tab or device, the project list, an agent, or this
	 * tab's own save): the editor shows the new name unless it was renamed here since (its name is no
	 * longer `was`), and its next save keeps it. When the rename changed nothing else and this tab's saves
	 * were based on the copy it replaced, they go on from the renamed copy, so the next save is not refused
	 * as a change made elsewhere; a save of this tab that lands on that copy later does the same.
	 */
	renamedElsewhere({ id, name, was, revision, previous, nameOnly, mode, modeWas = null }: {
		id: string; name: string; was: string | null; revision: string; previous: string; nameOnly: boolean;
		/** Its new mode (null for none), when that changed too or instead, and the one it had. */
		mode?: ProjectMode | null; modeWas?: ProjectMode | null;
	}): void {
		if (this.active?.metadata.id !== id) return;
		if (nameOnly) {
			this.renamedCopies = [...this.renamedCopies.filter((copy) => copy.projectId === id).slice(-7), { projectId: id, previous, revision }];
			const session = this.editor.save.getCurrent();
			if (session?.projectId === id) this.followRenamedCopy(id, session.storageRevision);
		}
		this.showStoredName({ id, name, was });
		// Changed here since: this tab's own stands.
		if (mode !== undefined && mode !== modeWas && (this.active.metadata.mode ?? null) === modeWas) {
			this.active = { ...this.active, metadata: withMode(this.active.metadata, mode) };
			this.updateMetadata(this.active);
			this.notify();
		}
	}

	/** Name-only renames made elsewhere of the open project: the stored revision each replaced, and the one it wrote. */
	private renamedCopies: { projectId: string; previous: string; revision: string }[] = [];

	/**
	 * A save based on a copy that was renamed (and nothing else) since goes on from the renamed copy. Each
	 * rename is followed once: a later save that writes the old copy again (renamed back here) is not moved.
	 */
	private followRenamedCopy(projectId: string, saveRevision: ProjectSaveRevision): void {
		for (;;) {
			const renamed = this.renamedCopies.find((copy) => copy.projectId === projectId && copy.previous === saveRevision.value);
			if (!renamed) return;
			this.renamedCopies = this.renamedCopies.filter((copy) => copy !== renamed);
			saveRevision.value = renamed.revision;
		}
	}

	/**
	 * The open project was deleted elsewhere: as when it is deleted here, what this tab has not saved is
	 * dropped (a save would bring it back) and the project closes. True when it was the open one.
	 */
	deletedElsewhere(id: string): boolean {
		if (this.active?.metadata.id !== id || this.deleting.has(id)) return false;
		this.deleted.add(id);
		this.editor.save.discardProject(id);
		this.advanceSession();
		this.supersedeLoads();
		storageService.forgetMediaManifest({ projectId: id });
		projectList.removeProjects(new Set([id]));
		this.active = null;
		this.editor.media.clearAllAssets();
		this.editor.scenes.clearScenes();
		releaseTextScratch();
		this.notify();
		return true;
	}

	private duplicateQueue: Promise<unknown> = Promise.resolve();

	/** Duplicates run one after another, so a second duplicate sees the first's "(1)" and picks "(2)". */
	duplicateProjects({ ids }: { ids: string[] }): Promise<string[]> {
		const run = this.duplicateQueue.then(() => this.duplicateNow({ ids }), () => this.duplicateNow({ ids }));
		this.duplicateQueue = run.catch(() => {});
		return run;
	}

	private async duplicateNow({ ids }: { ids: string[] }): Promise<string[]> {
		const uniqueIds = Array.from(new Set(ids));
		if (uniqueIds.length === 0) return [];

		try {
			// The copy is made of what is stored: the last edits get there first.
			for (const id of uniqueIds) {
				const unsaved = await this.editor.save.settleProject(id);
				if (unsaved) throw new Error(`Earlier changes of this project are not saved yet: ${unsaved}`);
			}
			const getDuplicateBaseName = ({ name }: { name: string }) => {
				const match = name.match(/^\((\d+)\)\s+(.+)$/);
				const number = match ? Number.parseInt(match[1], 10) : null;
				const baseName = match ? match[2] : name;
				return { baseName, number };
			};

			const loadResults = await Promise.all(
				uniqueIds.map(async (projectId) => {
					const result = await storageService.loadProject({ id: projectId });
					return { projectId, project: result?.project ?? null };
				}),
			);

			const missingProjectIds = loadResults
				.filter((result) => !result.project)
				.map((result) => result.projectId);

			if (missingProjectIds.length > 0) {
				toast.error(
					missingProjectIds.length === 1
						? getBrowserTranslator()("projects.notFound")
						: getBrowserTranslator()("projects.notFoundMany"),
					{
						description:
							missingProjectIds.length === 1
								? getBrowserTranslator()("common.tryAgain")
								: getBrowserTranslator()("projects.notFoundManyDescription"),
					},
				);
				throw new Error(`Projects not found: ${missingProjectIds.join(", ")}`);
			}

			const projectsToDuplicate = loadResults.flatMap((result) =>
				result.project ? [result.project] : [],
			);

			const maxNumberByBaseName = new Map<string, number>();

			for (const project of this.savedProjects) {
				const { baseName, number } = getDuplicateBaseName({
					name: project.name,
				});

				if (number === null) continue;

				const currentMax = maxNumberByBaseName.get(baseName);
				if (currentMax === undefined || number > currentMax) {
					maxNumberByBaseName.set(baseName, number);
				}
			}

			const nextNumberByBaseName = new Map<string, number>();
			for (const [baseName, maxNumber] of maxNumberByBaseName) {
				nextNumberByBaseName.set(baseName, maxNumber + 1);
			}

			const duplicationPlans = projectsToDuplicate.map((project) => {
				const { baseName } = getDuplicateBaseName({
					name: project.metadata.name,
				});
				const nextNumber = nextNumberByBaseName.get(baseName) ?? 1;
				nextNumberByBaseName.set(baseName, nextNumber + 1);

				const newProjectId = generateUUID();
				const newProject: TProject = {
					...project,
					metadata: {
						...project.metadata,
						id: newProjectId,
						name: `(${nextNumber}) ${baseName}`,
						createdAt: new Date(),
						updatedAt: new Date(),
					},
				};

				return {
					newProjectId,
					newProject,
					sourceProjectId: project.metadata.id,
				};
			});

			const made = duplicationPlans.map(({ newProjectId }) => newProjectId);
			const unread = await this.copyProjects(duplicationPlans).catch(async (error) => {
				// A copy without all of its media looks like a whole one in the list: it goes.
				await Promise.allSettled(made.map((id) => storageService.deleteProject({ id })));
				throw error;
			});
			if (unread.length) toast.warning(getBrowserTranslator()("projects.duplicateMissing", { files: unread.join(", ") }));
			for (const { newProject, sourceProjectId } of duplicationPlans) {
				if (projectList.getProjects().find(({ id }) => id === sourceProjectId)?.has3dScene) newProject.metadata.has3dScene = true;
				this.updateMetadata(newProject);
			}
			return made;
		} catch (error) {
			console.error("Failed to duplicate projects:", error);
			toast.error(getBrowserTranslator()("projects.duplicateFailed"), {
				description:
					error instanceof Error ? localizeErrorDetail(error.message, getBrowserTranslator()) : getBrowserTranslator()("common.tryAgain"),
			});
			throw error;
		}
	}

	/** Writes the copies with their thumbnails and media; answers the names of media that could not be read. */
	private async copyProjects(plans: readonly { newProjectId: string; newProject: TProject; sourceProjectId: string }[]): Promise<string[]> {
		await Promise.all(
			plans.map(async ({ newProject, newProjectId }) => {
				await storageService.saveProject({ project: newProject, includeView: true });
				const { thumbnail } = newProject.metadata;
				if (!thumbnail?.startsWith("/api/storage/projects/")) return;
				newProject.metadata.thumbnail = undefined;
				try {
					const response = await fetch(thumbnail, { signal: AbortSignal.timeout(10_000) });
					if (response.ok) {
						newProject.metadata.thumbnail = await storageService.saveProjectThumbnail({
							id: newProjectId, thumbnail: await response.blob(),
						});
					}
				} catch (error) {
					console.error("Failed to copy project thumbnail:", error);
				}
			}),
		);

		const unread: string[] = [];
		for (const { sourceProjectId, newProjectId, newProject } of plans) {
			// Media the timeline uses are copied even if their draft's promotion never finished.
			const mediaAssets = await storageService.loadAllMediaAssets({
				projectId: sourceProjectId,
				usedIds: mediaIdsInScenes(newProject.scenes ?? []),
				onFailed: ({ name }) => unread.push(name),
			});
			// One after another: the server copies whole recordings.
			for (const mediaAsset of mediaAssets) await storageService.saveMediaAsset({ projectId: newProjectId, mediaAsset, copyFrom: sourceProjectId });
		}
		return unread;
	}

	async updateSettings({
		settings,
		pushHistory = true,
		settingsBeforePreview,
	}: {
		settings: Partial<TProjectSettings>;
		pushHistory?: boolean;
		settingsBeforePreview?: Partial<TProjectSettings>;
	}): Promise<void> {
		if (!this.active) return;

		const command = new UpdateProjectSettingsCommand(settings, settingsBeforePreview, pushHistory);
		if (pushHistory) {
			this.editor.command.execute({ command });
			// A settings change is one deliberate choice (a canvas size, a frame rate, a background): it is
			// written now instead of after the usual delay, so a reload right after it keeps it. Previews
			// (a color being dragged) are not history steps and wait for the delay as edits do.
			void this.editor.save.settle();
			return;
		}

		command.execute();
	}

	getFpsEditRevision(): symbol | undefined {
		return this.fpsEditRevision;
	}

	setFpsEditRevision(revision: symbol | undefined): void {
		this.fpsEditRevision = revision;
	}

	ratchetFpsForImportedMedia({
		importedAssets,
	}: {
		importedAssets: Array<Pick<MediaAsset, "type" | "fps" | "light">>;
	}): import("opencut-wasm").FrameRate | null {
		if (!this.active) return null;

		const nextFps = getRaisedProjectFpsForImportedMedia({
			currentFps: this.active.settings.fps,
			importedAssets,
		});
		if (nextFps === null) return null;

		const previous = frameRateToFloat(this.active.settings.fps);
		new UpdateProjectSettingsCommand({ fps: nextFps }).execute();
		// Upstream behaviour (manual imports): the project follows the fastest footage. Say so,
		// since frame-based timing changes with it.
		const format = (fps: number) => Number(fps.toFixed(3)).toString();
		toast.info(getBrowserTranslator()("projects.raisedFps", { fps: format(frameRateToFloat(nextFps)) }), {
			description: getBrowserTranslator()("projects.raisedFpsDetail", { fps: format(previous) }),
		});
		return nextFps;
	}

	async ensureThumbnail({ session = this.session } = {}): Promise<void> {
		if (session !== this.session || this.active?.metadata.thumbnail) return;
		try {
			await this.updateThumbnailFromTimeline({ isFirst: true });
		} catch (error) {
			console.error("Failed to generate project thumbnail:", error);
		}
	}

	/**
	 * After a save: a project without a card gets one as soon as its first frame shows something, as the page may be
	 * closed without Exit. Not while a person watches, records or exports: they share the renderer. A later save tries again.
	 */
	private async drawFirstCard(): Promise<void> {
		const { session } = this;
		const id = this.active?.metadata.id;
		const isWanted = () => session === this.session && !this.active?.metadata.thumbnail &&
			!this.exportState.isExporting && !this.editor.renderer.isExportRunning() && !this.editor.playback.getIsPlaying() && !this.editor.voiceOver.isCapturing();
		if (!id || this.firstCard || (this.firstCardTries.get(id) ?? 0) >= 3 || !isWanted()) return;
		this.firstCard = true;
		try {
			await new Promise<void>((resolve) => {
				if (typeof requestIdleCallback === "function") requestIdleCallback(() => resolve(), { timeout: 3000 });
				else setTimeout(resolve, 0);
			});
			if (!isWanted() || !this.showsFirstFrame()) return;
			this.firstCardTries.set(id, (this.firstCardTries.get(id) ?? 0) + 1);
			await this.updateThumbnailFromTimeline({ isFirst: true });
		} catch (error) {
			console.error("Failed to generate project thumbnail:", error);
		} finally {
			this.firstCard = false;
		}
	}

	/** Whether the open scene shows something at its start: a card of nothing would be black. */
	private showsFirstFrame(): boolean {
		const scene = this.editor.scenes.getActiveSceneOrNull();
		return !!scene && firstFrameElements(this.editor.scenes.getScenes(), scene.id).some(({ type }) => type !== "effect" && type !== "compound");
	}

	async prepareExit(): Promise<void> {
		const take = this.editor.voiceOver.finishForNavigation();
		if (take) await take;
		if (!this.active) return;
		this.storePlayhead();
		// The card's thumbnail is drawn while the project list opens: Exit does not wait for a fresh
		// renderer to decode the first frame (about 0.4 s on a real project). Nothing changed since the
		// card's picture was drawn: it is not drawn again.
		void this.updateThumbnailFromTimeline({ afterClose: true, unlessUnchanged: true }).catch((error) => {
			console.error("Failed to generate project thumbnail on exit:", error);
		});
	}

	/**
	 * Sets what a project is for, or clears it (null). The open project changes in the editor and its
	 * session saves it; a closed one is changed on its stored copy, like a rename.
	 */
	async setProjectMode({ id, mode }: { id: string; mode: ProjectMode | null }): Promise<boolean> {
		const change = (metadata: TProjectMetadata) => withMode(metadata, mode);
		try {
			if (this.changeActiveMetadata({ id, change })) {
				if (!(await this.editor.save.flush())) throw new Error(this.editor.save.getLastError(id) ?? "The change is not saved yet");
				return true;
			}
			const unsaved = await this.editor.save.settleProject(id);
			if (unsaved) throw new Error(`Earlier changes of this project are not saved yet: ${unsaved}`);
			const writing = storageService.setProjectMode({ id, mode });
			this.renames.set(id, writing);
			const metadata = await writing.finally(() => {
				if (this.renames.get(id) === writing) this.renames.delete(id);
			});
			if (!metadata) throw new Error("Project not found");
			this.updateSavedMetadata(metadata);
			this.notify();
			// Opened meanwhile: changed in the editor too, so its saves keep it.
			this.changeActiveMetadata({ id, change });
			return true;
		} catch (error) {
			console.error("Failed to set the project mode:", error);
			toast.error(getBrowserTranslator()("projects.modeFailed"), {
				description: error instanceof Error ? localizeErrorDetail(error.message, getBrowserTranslator()) : undefined,
			});
			return false;
		}
	}

	isInvalidProjectId({ id }: { id: string }): boolean {
		return this.invalidProjectIds.has(id);
	}

	markProjectIdAsInvalid({ id }: { id: string }): void {
		this.invalidProjectIds.add(id);
		this.notify();
	}

	clearInvalidProjectIds(): void {
		this.invalidProjectIds.clear();
		this.notify();
	}

	getActive(): TProject {
		if (!this.active) {
			throw new Error("No active project");
		}
		return this.active;
	}

	/** The Mix being edited: the open scene, or the user scene holding the open compound clip. */
	getActiveMix(): TScene | null {
		return mixOf(this.editor.scenes.getScenes(), this.editor.scenes.getActiveSceneOrNull()?.id);
	}

	/** The frame the open timeline renders in: the canvas of the Mix being edited. */
	getCanvasSize(): TCanvasSize {
		return mixCanvas(this.getActiveMix(), this.getActive().settings.canvasSize);
	}

	getCanvasSizeOrNull(): TCanvasSize | null {
		return this.active ? this.getCanvasSize() : null;
	}

	/**
	 * for agents:
	 * in most cases, the project is guaranteed to be active, in which getActive() should be used instead.
	 * for very rare cases, this function may be used.
	 */
	getActiveOrNull(): TProject | null {
		return this.active;
	}

	getTimelineViewState(): TTimelineViewState {
		return this.active?.timelineViewState ?? DEFAULTS.timeline.viewState;
	}

	setTimelineViewState({ viewState, sceneId = this.active?.currentSceneId }: { viewState: TTimelineViewState; sceneId?: string }): void {
		if (!this.active) return;
		const current = this.getTimelineViewState();
		const sceneChanged = sceneId !== this.active.currentSceneId;
		if (
			!sceneChanged &&
			current.zoomLevel === viewState.zoomLevel &&
			current.scrollLeft === viewState.scrollLeft &&
			current.playheadTime === viewState.playheadTime
		) return;
		this.active = {
			...this.active,
			currentSceneId: sceneId ?? this.active.currentSceneId,
			timelineViewState: viewState,
		};
		this.editor.save.markNavigationDirty();
		if (sceneChanged) this.notify();
	}

	/** Takes the playhead of the open scene into the saved view. */
	storePlayhead(): void {
		this.setTimelineViewState({
			viewState: { ...this.getTimelineViewState(), playheadTime: this.editor.playback.getCurrentTime() },
		});
	}

	/** The project list, shared with the home page, which shows it without the editor (see project-list.ts). */
	private get savedProjects(): TProjectMetadata[] {
		return projectList.getProjects();
	}

	getIsLoading(): boolean {
		return this.isLoading;
	}

	getMigrationState(): MigrationState {
		return this.migrationState;
	}

	/** The current project session (see `session`). */
	getSession(): number {
		return this.session;
	}

	getSessionSignal(): AbortSignal {
		return this.sessionController.signal;
	}

	canImportMedia(projectId: string): boolean {
		return this.active?.metadata.id === projectId && !this.deleting.has(projectId);
	}

	private advanceSession(): void {
		if (this.editor.playback.getIsPlaying()) this.editor.playback.pause();
		const previous = this.sessionController;
		this.session++;
		this.sessionController = new AbortController();
		this.fpsEditRevision = undefined;
		this.cancelExport();
		this.resetExportState();
		this.editor.command.clear();
		this.editor.timeline.cancelPreviewGesture();
		this.editor.timeline.discardPreview();
		previous.abort();
	}

	setActiveProject({ project }: { project: TProject }): void {
		if (this.active?.metadata.id !== project.metadata.id) {
			// Another project put in place directly: it gets its own save session (the open one's unsaved
			// edits are kept, see SaveManager.open).
			this.advanceSession();
			this.supersedeLoads();
			this.editor.save.open({ projectId: project.metadata.id, session: this.session, name: project.metadata.name, savedAt: project.metadata.updatedAt, loading: false });
		}
		this.active = project;
		this.notify();
	}

	subscribe(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	/** Throws when a project cannot be opened because it is being deleted (or was). */
	private assertOpenable(id: string): void {
		// Not "not found" while the delete runs: the editor would show the project as gone, although the
		// delete can still fail.
		if (this.deleting.has(id)) throw new Error("This project is being deleted");
		if (this.deleted.has(id)) throw new ProjectNotFoundError(id);
	}

	/**
	 * The editor's project was replaced or closed directly: a load still running no longer owns it (it
	 * stops before it installs, or after its next step), and the editor is not loading any more.
	 */
	private supersedeLoads(): void {
		this.loadSequence++;
		this.installing = null;
		this.isLoading = false;
	}

	/**
	 * Another tab renamed the open project (live sync): the stored name is shown here, with nothing to save.
	 * Not when this tab's name is no longer `was` (renamed here since that save: that rename is on its way).
	 */
	showStoredName({ id, name, was }: { id: string; name: string; was: unknown }): void {
		if (this.active?.metadata.id !== id || this.active.metadata.name !== was || name === was) return;
		const { autoNamed: _named, ...metadata } = this.active.metadata;
		this.active = { ...this.active, metadata: { ...metadata, name } };
		this.updateMetadata(this.active);
		this.notify();
	}

	/**
	 * Another tab changed the open project's settings (live sync): the stored ones are shown here (canvas
	 * size, frame rate, background), with nothing to save and no Undo step. Not when this tab's settings are
	 * no longer `was` (changed here since that save: that change is on its way).
	 */
	showStoredSettings({ id, settings, was }: { id: string; settings: Record<string, unknown>; was: unknown }): void {
		if (this.active?.metadata.id !== id || !sameValue(this.active.settings, was) || sameValue(settings, was)) return;
		this.active = { ...this.active, settings: completeProjectSettings(settings) };
		// A step that changed settings now takes back only this tab's own (settingsStillAt), not the ones just shown.
		this.editor.command.noteExternalSettingsChange();
		this.notify();
	}

	/** Renames the open project in the editor (saved by its session); false when `id` is not open. */
	private renameActive({ id, name }: { id: string; name: string }): boolean {
		return this.changeActiveMetadata({ id, change: ({ autoNamed: _named, ...metadata }) => ({ ...metadata, name }) });
	}

	/**
	 * A new project still named "New project" takes the name of the first media added to it, without its
	 * extension, so the project list does not fill up with the same name (#1736). Once only: a project the
	 * person renamed, or one named so already, keeps its name.
	 */
	nameAfterMedia({ projectId, name }: { projectId: string; name: string }): void {
		if (this.active?.metadata.id !== projectId || !this.active.metadata.autoNamed) return;
		const named = name.replace(/\.[A-Za-z0-9]{1,8}$/, "").trim().slice(0, MAX_AUTO_NAME);
		if (named) this.renameActive({ id: projectId, name: named });
	}

	/** Changes the open project's metadata, which its session then saves (its timeline is newer than the stored one). */
	private changeActiveMetadata({ id, change }: { id: string; change: (metadata: TProjectMetadata) => TProjectMetadata }): boolean {
		if (this.active?.metadata.id !== id) return false;
		this.active = { ...this.active, metadata: { ...change(this.active.metadata), updatedAt: new Date() } };
		this.notify();
		this.updateMetadata(this.active);
		this.editor.save.markDirty({ force: true });
		return true;
	}

	/**
	 * Draws the first frame as the project's thumbnail. `afterClose`: the project may close while it
	 * draws (Exit): the scene is taken now, its media URLs are held until the frame is drawn, and the
	 * thumbnail is saved in the background for the project it was taken from. `unlessUnchanged`: not
	 * when the saved thumbnail was drawn from the same project (see thumbnailKey). `isFirst`: only a picture that
	 * has everything and is not of one color (a title that fades in is not there yet), as it stays until Exit.
	 */
	private async updateThumbnailFromTimeline({ afterClose = false, unlessUnchanged = false, isFirst = false } = {}): Promise<boolean> {
		const activeScene = this.editor.scenes.getActiveSceneOrNull();
		if (!this.active || !activeScene || typeof document === "undefined") return false;
		const taken = this.active.metadata;
		const id = taken.id;
		const scenes = this.editor.scenes.getScenes();
		// The list has a sign of its own for a project that shows nothing yet.
		if (!taken.thumbnail && !this.thumbnailUploads.has(id) && !this.showsFirstFrame()) return false;
		let drawnFrom: string | null = null;
		try {
			drawnFrom = thumbnailKey({ scenes, activeSceneId: activeScene.id, settings: this.active.settings, assets: this.editor.media.getAssets() });
		} catch (error) {
			console.error("Failed to read what the project thumbnail is drawn from:", error);
		}
		// Unchanged since the saved picture was drawn, and no newer one is still uploading: not drawn again.
		if (unlessUnchanged && taken.thumbnail && drawnFrom !== null && savedThumbnailKey(id) === drawnFrom &&
			!this.thumbnailUploads.has(id)) return false;
		const generation = (this.thumbnailGenerations.get(id) ?? 0) + 1;
		this.thumbnailGenerations.set(id, generation);
		const signal = afterClose ? AbortSignal.timeout(THUMBNAIL_AFTER_CLOSE_MS) : this.getSessionSignal();
		const { tracks, space } = activeScene;
		const mediaAssets = this.editor.media.getAssets();
		const duration = this.editor.timeline.getTotalDuration();
		const { background, shutterAngle } = this.active.settings;
		const canvasSize = previewCanvasSize(mixCanvas(mixOf(this.editor.scenes.getScenes(), activeScene.id), this.active.settings.canvasSize));

		const scene = buildScene({
			tracks,
			mediaAssets,
			duration: duration || 1,
			canvasSize,
			background,
			shutterAngle,
			scenes,
			space,
		});

		const shown = firstFrameElements(scenes, activeScene.id);
		const assetsById = new Map(mediaAssets.map((asset) => [asset.id, asset]));
		let fontsIn = true;
		// A medium the picture cannot draw (unreadable, not loaded, or of another type than its clip) replaces
		// no card the project has.
		let mediaFailed = shown.some((element) =>
			((element.type === "video" || element.type === "image") && !drawsMedia(element, assetsById.get(element.mediaId))) ||
			drawnLutIds(element).some((id) => assetsById.get(id)?.type !== "lut"));
		const renderer = new CanvasRenderer({
			width: canvasSize.width,
			height: canvasSize.height,
			fps: this.active.settings.fps,
			renderScale: Math.min(1, 480 / Math.max(canvasSize.width, canvasSize.height)),
			exactFrames: true,
			strictVideoDecoding: true,
			onMediaFailure: () => { mediaFailed = true; },
		});
		// Closing the project revokes its media URLs: an image on the first frame must still load.
		const releaseUrls = afterClose ? holdMediaUrls() : undefined;
		try {
			// Text is drawn in its fonts, when they come in time; otherwise in a fallback, and not remembered.
			const fonts = getFontsForElements(shown);
			if (fonts.length > 0) {
				let timer: ReturnType<typeof setTimeout> | undefined;
				fontsIn = await Promise.race([
					loadFontsChecked({ fonts }).catch(() => false),
					new Promise<false>((resolve) => { timer = setTimeout(() => resolve(false), FONT_WAIT_MS); }),
				]).finally(() => clearTimeout(timer));
				if (signal.aborted) return false;
			}
			await renderer.render({ node: scene, time: 0, signal });
		} catch (error) {
			if (signal.aborted) return false;
			throw error;
		} finally {
			renderer.videoCache.clear();
			releaseUrls?.();
			// A 3D model loaded again for the closed project's card is let go once more, unless a project
			// opened meanwhile (its own close releases what is left).
			if (afterClose && !this.active) {
				loadedModelTools()?.releaseModels();
				loadedLottieTools()?.releaseLotties();
				releaseSpacePictures();
			}
		}
		if (isFirst && (mediaFailed || isPlainPicture(renderer.getOutputCanvas()))) return false;
		const thumbnail = await new Promise<Blob | null>((resolve) =>
			renderer.getOutputCanvas().toBlob(resolve, "image/webp", 0.78),
		);
		const metadata = afterClose ? taken : this.active?.metadata;
		if (!thumbnail || metadata?.id !== id || signal.aborted || generation !== this.thumbnailGenerations.get(id)) return false;
		// A medium could not be drawn: the card the project has, one still uploading, or one saved in this page
		// session stays (a project without any still gets this one).
		if (mediaFailed && (taken.thumbnail || this.thumbnailUploads.has(id) || this.cardsSaved.has(id))) return false;
		const upload = this.publishThumbnail(metadata, thumbnail, fontsIn && !mediaFailed ? drawnFrom : null);
		if (afterClose) {
			void upload.catch((error) => console.error("Failed to save project thumbnail on exit:", error));
		} else {
			await upload;
		}
		return true;
	}

	/** `drawnFrom`: the key the picture was fully drawn from, remembered once it is saved (null: not remembered). */
	private async publishThumbnail(metadata: TProjectMetadata, thumbnail: Blob, drawnFrom: string | null): Promise<void> {
		const id = metadata.id;
		const previous = this.thumbnailUploads.get(id) ?? Promise.resolve();
		// An opening thumbnail still uploading must not replace a newer thumbnail from Exit.
		const upload = previous.catch(() => {}).then(async () => {
			if (this.deleted.has(id)) return;
			const url = await storageService.saveProjectThumbnail({ id, thumbnail });
			if (this.deleted.has(id)) return;
			rememberThumbnailKey(id, drawnFrom);
			this.cardsSaved.add(id);
			projectList.putThumbnail(metadata, url);
			if (this.active?.metadata.id === id) {
				this.active = { ...this.active, metadata: { ...this.active.metadata, thumbnail: url } };
			}
			this.notify();
		});
		this.thumbnailUploads.set(id, upload);
		try {
			await upload;
		} finally {
			if (this.thumbnailUploads.get(id) === upload) this.thumbnailUploads.delete(id);
		}
	}

	/** Project list entry only, without notifying the editor (it does not show the list). */
	private updateSavedMetadata(metadata: TProjectMetadata): void {
		projectList.putProject(metadata);
	}

	private updateMetadata(project: TProject): void {
		projectList.putProject(project.metadata);
		this.notify();
	}

	private notify(): void {
		this.listeners.forEach((fn) => {
			fn();
		});
	}
}
