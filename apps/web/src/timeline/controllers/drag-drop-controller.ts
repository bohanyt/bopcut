import { getBrowserTranslator } from "@/i18n/browser";
import { loadIcon } from "@/stickers/providers/iconify";
import { toast } from "sonner";
import { hasWebMedia, mediaGroupsOf } from "@/media/web-drop";
import { fetchDroppedMedia } from "@/media/web-drop-import";
import { resolveStickerIntrinsicSize } from "@/stickers";
import { parseStickerId } from "@/stickers/sticker-id";
import type { DragEvent } from "react";
import type { MediaImportSession, MediaManager } from "@/core/managers/media-manager";
import { type ImportFailure, showMediaUploadToast } from "@/media/upload-toast";
import type { ProcessedMediaAsset } from "@/media/processing";
import { readAheadFor } from "@/media/read-ahead";
import { isClipMedia } from "@/media/media-utils";
import { releaseMediaAssetUrls } from "@/media/url-release";
import {
	DEFAULT_NEW_ELEMENT_DURATION,
	toElementDurationTicks,
} from "@/timeline/creation";
import { BASE_TIMELINE_PIXELS_PER_SECOND } from "@/timeline/scale";
import type { FrameRate } from "opencut-wasm";
import {
	buildTextElement,
	buildGraphicElement,
	buildStickerElement,
	buildElementFromMedia,
	buildEffectElement,
} from "@/timeline/element-utils";
import { AddTrackCommand, InsertElementCommand } from "@/commands/timeline";
import { BatchCommand } from "@/commands";
import type { Command } from "@/commands/base-command";
import { computeDropTarget, getTrackAtY } from "@/timeline/components/drop-target";
import { fitNewTextToCanvas } from "@/text/fit-new-text";
import { getDefaultTextPreset, withDefaultTextStyle } from "@/text/default-preset";
import { new3dText } from "@/text3d/looks";
import type { TimelineDragSource } from "@/timeline/drag-source";
import type {
	TrackType,
	DropTarget,
	ElementType,
	SceneTracks,
	TimelineTrack,
	CreateTimelineElement,
} from "@/timeline";
import type { TimelineDragData } from "@/timeline/drag";
import type { TransitionType } from "@/agent/clip-transition";
import type { MediaAsset } from "@/media/types";
import { type MediaTime, mediaTime, TICKS_PER_SECOND, ZERO_MEDIA_TIME } from "@/wasm";
import { emptyMainTakesDrop } from "@/timeline/placement/main-track";

// --- Config ---

export interface DragDropConfig {
	zoomLevel: number;
	/** Height of a track's expanded keyframe lanes (ordered track index). */
	getTrackExtraHeight?: (trackIndex: number) => number;
	getContainerEl: () => HTMLDivElement | null;
	getHeaderEl: () => HTMLElement | null;
	getTracksScrollEl: () => HTMLDivElement | null;
	getActiveProjectFps: () => FrameRate | null;
	/** The project's frame, which a dropped text is sized to fit. */
	getCanvasSize?: () => { width: number; height: number } | null;
	startMediaImport: () => MediaImportSession | null;
	getSceneId: () => string | null;
	getSceneTracks: () => SceneTracks;
	getCurrentPlayheadTime: () => MediaTime;
	getMediaAssets: () => MediaAsset[];
	dragSource: TimelineDragSource;
	/** Asks first when dropped files look like one split recording: those joined are one file then, null calls the drop off. */
	joinSplitFiles?: MediaManager["joinSplitFiles"];
	importMediaFile: MediaManager["importFile"];
	/**
	 * Reads a dropped file for Media (processMediaFile), so the next files are read while one is saved and
	 * placed. Without it each file is read only when its turn comes.
	 */
	readMediaFile?: (args: { file: File; signal: AbortSignal; quiet: boolean; onFailure: (reason: string) => void }) => Promise<ProcessedMediaAsset | null>;
	/** The asset already in Media for a dropped file, used instead of importing a second copy. */
	findImportedMedia?: (file: File, session: MediaImportSession) => MediaAsset | undefined;
	/** Whether a dropped file is already in Media, without using it (see findImportedMedia): it is not read ahead. */
	isImportedMedia?: (file: File) => boolean;
	executeCommand: (command: Command) => void;
	insertElement: (args: {
		placement: { mode: "explicit"; trackId: string };
		element: CreateTimelineElement;
	}) => void;
	addClipEffect: (args: {
		trackId: string;
		elementId: string;
		effectType: string;
	}) => void;
	/** The cut a transition dropped at `time` on `track` goes to: at an end of the clip there. */
	cutAt?: (args: { track: TimelineTrack; time: MediaTime }) => { at: MediaTime; clipId: string } | null;
	addTransition?: (args: { trackId: string; elementId: string; type: TransitionType }) => void;
	/** Puts a template on this track, or on a new one at a place in the list of tracks. */
	addTemplate?: (args: { id: string; startTime: MediaTime; trackId?: string; newTrackAt?: number }) => void;
}

function sameDropTarget(a: DropTarget | null, b: DropTarget | null): boolean {
	if (a === b) return true;
	if (!a || !b) return false;
	return a.trackIndex === b.trackIndex && a.isNewTrack === b.isNewTrack && a.insertPosition === b.insertPosition &&
		a.xPosition === b.xPosition && a.targetElement?.elementId === b.targetElement?.elementId &&
		a.targetElement?.trackId === b.targetElement?.trackId;
}

export interface DragDropConfigRef {
	readonly current: DragDropConfig;
}

// --- State ---

interface DragOverState {
	kind: "over";
	dropTarget: DropTarget | null;
	elementType: ElementType | null;
}

type DragDropState = { kind: "idle" } | DragOverState;

interface TimelineCoords {
	mouseX: number;
	mouseY: number;
}

// --- Pure helpers ---

function elementTypeFromDrag({
	dragData,
}: {
	dragData: Exclude<TimelineDragData, { type: "transition" }>;
}): ElementType {
	switch (dragData.type) {
		case "text":
			return "text";
		case "graphic":
			return "graphic";
		case "sticker":
			return "sticker";
		case "effect":
			return "effect";
		case "media":
			return dragData.mediaType;
		case "template":
			return "compound";
	}
}

/** A template goes above the video: over Main it gets a new track right above it. */
function aboveMain(target: DropTarget, { overlay }: SceneTracks): DropTarget {
	return target.isNewTrack || target.trackIndex !== overlay.length ? target : { ...target, isNewTrack: true, insertPosition: "above" };
}

function startOfMain({ overlay }: SceneTracks): DropTarget {
	return { trackIndex: overlay.length, isNewTrack: false, insertPosition: null, xPosition: ZERO_MEDIA_TIME, targetElement: null };
}

function getTargetElementTypesForDrag({
	dragData,
}: {
	dragData: TimelineDragData;
}): string[] | undefined {
	if (dragData.type === "effect") return dragData.targetElementTypes;
	if (dragData.type === "media") return dragData.targetElementTypes;
	return undefined;
}

function getDurationForDrag({
	dragData,
	mediaAssets,
}: {
	dragData: TimelineDragData;
	mediaAssets: MediaAsset[];
}): MediaTime {
	if (dragData.type === "template") return toElementDurationTicks({ seconds: dragData.duration });
	if (dragData.type !== "media") return DEFAULT_NEW_ELEMENT_DURATION;
	const media = mediaAssets.find((asset) => asset.id === dragData.id);
	return toElementDurationTicks({ seconds: media?.duration });
}

function orderedTracks({
	sceneTracks,
}: {
	sceneTracks: SceneTracks;
}): TimelineTrack[] {
	return [...sceneTracks.overlay, sceneTracks.main, ...sceneTracks.audio];
}

// --- Controller ---

export class DragDropController {
	private state: DragDropState = { kind: "idle" };
	private enterCount = 0;
	/** Dropped files (or web media) still being read before their clips land. */
	private dropping = 0;
	private readonly subscribers = new Set<() => void>();
	private readonly configRef: DragDropConfigRef;

	constructor(deps: { configRef: DragDropConfigRef }) {
		this.configRef = deps.configRef;
		this.onDragEnter = this.onDragEnter.bind(this);
		this.onDragOver = this.onDragOver.bind(this);
		this.onDragLeave = this.onDragLeave.bind(this);
		this.onDrop = this.onDrop.bind(this);
	}

	private get config(): DragDropConfig {
		return this.configRef.current;
	}

	get isDragOver(): boolean {
		return this.state.kind !== "idle";
	}

	/** Whether dropped files are still being imported: the timeline's empty hint stays hidden until they land. */
	get isDropping(): boolean {
		return this.dropping > 0;
	}

	get dropTarget(): DropTarget | null {
		return this.state.kind === "over" ? this.state.dropTarget : null;
	}

	get dragElementType(): ElementType | null {
		return this.state.kind === "over" ? this.state.elementType : null;
	}

	subscribe(fn: () => void): () => void {
		this.subscribers.add(fn);
		return () => this.subscribers.delete(fn);
	}

	destroy(): void {
		this.subscribers.clear();
	}

	// --- Drag event handlers (bound, stable, passed as React props) ---

	onDragEnter(event: DragEvent): void {
		event.preventDefault();
		const hasAsset = this.config.dragSource.isActive();
		const hasFiles = event.dataTransfer.types.includes("Files") || hasWebMedia([...event.dataTransfer.types]);
		if (!hasAsset && !hasFiles) return;

		this.enterCount += 1;
		if (this.state.kind === "idle") {
			this.setOver({ dropTarget: null, elementType: null });
		}
	}

	onDragOver(event: DragEvent): void {
		event.preventDefault();

		const coords = this.getMouseTimelineCoords({ event });
		if (!coords) return;

		const dragData = this.config.dragSource.getActive();
		const hasFiles = event.dataTransfer.types.includes("Files") || hasWebMedia([...event.dataTransfer.types]);
		const isExternal = hasFiles && !dragData;

		if (!dragData) {
			if (hasFiles && isExternal) {
				this.setOver({ dropTarget: null, elementType: null });
			}
			return;
		}

		if (dragData.type === "transition") {
			// It goes to a cut only: elsewhere there is nowhere to drop it.
			const cut = this.cutTarget(coords);
			this.setOver({ dropTarget: cut, elementType: null });
			event.dataTransfer.dropEffect = cut ? "copy" : "none";
			return;
		}

		const elementType = elementTypeFromDrag({ dragData });
		const duration = getDurationForDrag({
			dragData,
			mediaAssets: this.config.getMediaAssets(),
		});
		const targetElementTypes = getTargetElementTypesForDrag({ dragData });

		const sceneTracks = this.config.getSceneTracks();
		const found = computeDropTarget({
			elementType,
			mouseX: coords.mouseX,
			mouseY: coords.mouseY,
			tracks: sceneTracks,
			playheadTime: this.config.getCurrentPlayheadTime(),
			isExternalDrop: isExternal,
			elementDuration: duration,
			pixelsPerSecond: BASE_TIMELINE_PIXELS_PER_SECOND,
			zoomLevel: this.config.zoomLevel,
			getTrackExtraHeight: this.config.getTrackExtraHeight,
			targetElementTypes,
			frameRate: this.config.getActiveProjectFps(),
		});
		const target = dragData.type === "template" ? aboveMain(found, sceneTracks)
			: dragData.type === "media" && !found.targetElement && emptyMainTakesDrop(sceneTracks, dragData.mediaType) ? startOfMain(sceneTracks)
			: found;

		if (dragData.type === "effect" && dragData.clipsOnly && !target?.targetElement) {
			// Only a clip can take it: off a clip there is nowhere to drop it.
			this.setOver({ dropTarget: null, elementType });
			event.dataTransfer.dropEffect = "none";
			return;
		}
		this.setOver({ dropTarget: target, elementType });
		event.dataTransfer.dropEffect = "copy";
	}

	onDragLeave(event: DragEvent): void {
		event.preventDefault();
		if (this.enterCount === 0) return;
		this.enterCount -= 1;
		if (this.enterCount === 0) {
			this.setIdle();
		}
	}

	onDrop(event: DragEvent): void {
		event.preventDefault();
		this.enterCount = 0;

		const dragData = this.config.dragSource.getActive();
		const hasFiles = event.dataTransfer.files?.length > 0;
		// Media dragged from another web page arrive as links: read them now (the data is gone after this
		// event), fetch, then drop as files. Only drags that lit up the timeline count (not plain text).
		const webGroups = !dragData && !hasFiles && hasWebMedia([...event.dataTransfer.types]) ? mediaGroupsOf(event.dataTransfer) : [];
		const currentTarget = this.dropTarget;
		this.setIdle();
		if (!dragData && !hasFiles && webGroups.length === 0) return;

		try {
			if (dragData) {
				if (!currentTarget) return;
				this.executeAssetDrop({ target: currentTarget, dragData });
				return;
			}

			const coords = this.getMouseTimelineCoords({ event });
			if (!coords) return;
			const session = this.config.startMediaImport();
			const sceneId = this.config.getSceneId();
			if (!session || !sceneId) return;
			if (!hasFiles) {
				void this.whileDropping((async () => {
					const files = await fetchDroppedMedia({ groups: webGroups, signal: session.signal, kind: "drop" });
					if (!session.signal.aborted && files.length) await this.executeFileDrop({ session, sceneId, files, mouseX: coords.mouseX, mouseY: coords.mouseY });
				})()).catch((error) => console.error("Failed to process web drop:", error));
				return;
			}
			this.whileDropping(this.executeFileDrop({
				session,
				sceneId,
				files: Array.from(event.dataTransfer.files),
				mouseX: coords.mouseX,
				mouseY: coords.mouseY,
			})).catch((error) => {
				console.error("Failed to process file drop:", error);
			});
		} catch (error) {
			console.error("Failed to process drop:", error);
		}
	}

	// --- Private ---

	private setOver(state: {
		dropTarget: DropTarget | null;
		elementType: ElementType | null;
	}): void {
		// dragover fires many times a second while the pointer rests; re-render only on a change.
		const current = this.state;
		if (current.kind === "over" && current.elementType === state.elementType &&
			sameDropTarget(current.dropTarget, state.dropTarget)) return;
		this.state = { kind: "over", ...state };
		this.notify();
	}

	private whileDropping<T>(work: Promise<T>): Promise<T> {
		this.dropping += 1;
		this.notify();
		return work.finally(() => {
			this.dropping -= 1;
			this.notify();
		});
	}

	private setIdle(): void {
		this.state = { kind: "idle" };
		this.notify();
	}

	private notify(): void {
		for (const fn of this.subscribers) fn();
	}

	private getMouseTimelineCoords({
		event,
	}: {
		event: DragEvent;
	}): TimelineCoords | null {
		const scrollContainer = this.config.getTracksScrollEl();
		const referenceRect =
			scrollContainer?.getBoundingClientRect() ??
			this.config.getContainerEl()?.getBoundingClientRect();
		if (!referenceRect) return null;

		const scrollLeft = scrollContainer?.scrollLeft ?? 0;
		const scrollTop = scrollContainer?.scrollTop ?? 0;
		const headerHeight =
			this.config.getHeaderEl()?.getBoundingClientRect().height ?? 0;

		return {
			mouseX: event.clientX - referenceRect.left + scrollLeft,
			mouseY: event.clientY - referenceRect.top + scrollTop - headerHeight,
		};
	}

	/** The cut under the pointer, as a drop target. */
	private cutTarget({ mouseX, mouseY }: TimelineCoords): DropTarget | null {
		const tracks = orderedTracks({ sceneTracks: this.config.getSceneTracks() });
		const row = getTrackAtY({ mouseY, tracks, external: false, getTrackExtraHeight: this.config.getTrackExtraHeight });
		if (!row) return null;
		const track = tracks[row.trackIndex];
		const time = mediaTime({ ticks: Math.round((mouseX / (BASE_TIMELINE_PIXELS_PER_SECOND * this.config.zoomLevel)) * TICKS_PER_SECOND) });
		const cut = this.config.cutAt?.({ track, time });
		return cut ? {
			trackIndex: row.trackIndex, isNewTrack: false, insertPosition: null, xPosition: cut.at, atCut: true,
			targetElement: { elementId: cut.clipId, trackId: track.id },
		} : null;
	}

	// Shared insertion logic — new track vs existing track.
	private trackAt(target: DropTarget): TimelineTrack | undefined {
		return orderedTracks({ sceneTracks: this.config.getSceneTracks() })[target.trackIndex];
	}

	private insertAtTarget({
		element,
		target,
		trackType,
		trackId,
	}: {
		element: CreateTimelineElement;
		target: DropTarget;
		trackType: TrackType;
		/** The track that was at `target` when it was dropped, for one placed later. */
		trackId?: string;
	}): void {
		if (target.isNewTrack) {
			const addTrackCmd = new AddTrackCommand({
				type: trackType,
				index: target.trackIndex,
			});
			const insert = new InsertElementCommand({
				element,
				placement: { mode: "explicit", trackId: addTrackCmd.getTrackId() },
			});
			// The new track is part of adding the element: one step, named after the element.
			this.config.executeCommand(new BatchCommand([addTrackCmd, insert], undefined, insert.label));
			return;
		}

		const track = trackId ? orderedTracks({ sceneTracks: this.config.getSceneTracks() }).find(({ id }) => id === trackId) : this.trackAt(target);
		if (!track) return;
		this.config.insertElement({
			placement: { mode: "explicit", trackId: track.id },
			element,
		});
	}

	private executeAssetDrop({
		target,
		dragData,
	}: {
		target: DropTarget;
		dragData: TimelineDragData;
	}): void {
		switch (dragData.type) {
			case "text":
				this.executeTextDrop({ target, dragData });
				return;
			case "graphic":
				this.executeGraphicDrop({ target, dragData });
				return;
			case "sticker":
				this.executeStickerDrop({ target, dragData });
				return;
			case "effect":
				this.executeEffectDrop({ target, dragData });
				return;
			case "media":
				this.executeMediaDrop({ target, dragData });
				return;
			case "transition":
				if (target.targetElement) this.config.addTransition?.({ ...target.targetElement, type: dragData.transition });
				return;
			case "template": {
				const track = orderedTracks({ sceneTracks: this.config.getSceneTracks() })[target.trackIndex];
				this.config.addTemplate?.({
					id: dragData.id, startTime: target.xPosition,
					...(target.isNewTrack ? { newTrackAt: target.trackIndex } : { trackId: track?.id }),
				});
				return;
			}
		}
	}

	private executeTextDrop({
		target,
		dragData,
	}: {
		target: DropTarget;
		dragData: Extract<TimelineDragData, { type: "text" }>;
	}): void {
		// In the dragged card's style, else the default preset's when one is set (#6); then sized to the frame.
		const plain = buildTextElement({
			raw: {
				name: dragData.name ?? "",
				params: { content: dragData.content ?? "" },
			},
			startTime: target.xPosition,
		});
		const built = dragData.solid ? new3dText(plain, getDefaultTextPreset()) : withDefaultTextStyle(plain, dragData.preset);
		const canvas = this.config.getCanvasSize?.();
		const element = canvas ? fitNewTextToCanvas({ element: built, canvas }) : built;
		this.insertAtTarget({ element, target, trackType: "text" });
	}

	private executeStickerDrop({
		target,
		dragData,
	}: {
		target: DropTarget;
		dragData: Extract<TimelineDragData, { type: "sticker" }>;
	}): void {
		const { stickerId, name } = dragData;
		const { providerId, providerValue } = parseStickerId({ stickerId });
		const startTime = target.xPosition;
		// Its picture is read first. The timeline can change meanwhile: it goes on the track it was dropped on, in that scene only.
		const sceneId = this.config.getSceneId();
		const trackId = target.isNewTrack ? undefined : this.trackAt(target)?.id;
		const build = async () => {
			if (providerId === "icons") return buildGraphicElement({ definitionId: "icon", name, startTime, params: { iconName: providerValue, svg: await loadIcon(providerValue) } });
			const { width: intrinsicWidth, height: intrinsicHeight } = await resolveStickerIntrinsicSize({ stickerId });
			return buildStickerElement({ stickerId, name, startTime, intrinsicWidth, intrinsicHeight });
		};
		void build().then((element) => {
			if (this.config.getSceneId() !== sceneId) return;
			this.insertAtTarget({ element, target, trackType: "graphic", trackId });
		}).catch((error) => {
			console.error("Failed to add sticker:", error);
			toast.error(getBrowserTranslator()("stickers.addFailed"));
		});
	}

	private executeGraphicDrop({
		target,
		dragData,
	}: {
		target: DropTarget;
		dragData: Extract<TimelineDragData, { type: "graphic" }>;
	}): void {
		const element = buildGraphicElement({
			definitionId: dragData.definitionId,
			name: dragData.name,
			startTime: target.xPosition,
			params: dragData.params,
		});
		this.insertAtTarget({ element, target, trackType: "graphic" });
	}

	private executeMediaDrop({
		target,
		dragData,
	}: {
		target: DropTarget;
		dragData: Extract<TimelineDragData, { type: "media" }>;
	}): void {
		if (target.targetElement) {
			// Replace media source — not yet implemented
			return;
		}

		const mediaAsset = this.config
			.getMediaAssets()
			.find((asset) => asset.id === dragData.id);
		if (!mediaAsset || !isClipMedia(mediaAsset)) return;

		const trackType: TrackType =
			dragData.mediaType === "audio" ? "audio" : "video";
		const element = buildElementFromMedia({
			mediaId: mediaAsset.id,
			mediaType: mediaAsset.type,
			name: mediaAsset.name,
			duration: toElementDurationTicks({ seconds: mediaAsset.duration }),
			startTime: target.xPosition,
		});
		this.insertAtTarget({ element, target, trackType });
	}

	private executeEffectDrop({
		target,
		dragData,
	}: {
		target: DropTarget;
		dragData: Extract<TimelineDragData, { type: "effect" }>;
	}): void {
		if (target.targetElement) {
			this.config.addClipEffect({
				trackId: target.targetElement.trackId,
				elementId: target.targetElement.elementId,
				effectType: dragData.effectType,
			});
			return;
		}

		const element = buildEffectElement({
			effectType: dragData.effectType,
			startTime: target.xPosition,
		});

		this.insertAtTarget({ element, target, trackType: "effect" });
	}

	private async executeFileDrop({
		session,
		sceneId,
		files: dropped,
		mouseX,
		mouseY,
	}: {
		session: MediaImportSession;
		sceneId: string;
		files: File[];
		mouseX: number;
		mouseY: number;
	}): Promise<void> {
		const files = this.config.joinSplitFiles ? await this.config.joinSplitFiles({ session, files: dropped }) : dropped;
		if (!files?.length || session.signal.aborted) return;
		await showMediaUploadToast({
			filesCount: files.length,
			promise: async () => {
				const assetNames: string[] = [];
				const reusedNames: string[] = [];
				const luts: string[] = [];
				const failed: ImportFailure[] = [];
				// Two files or more: a failure shows no toast of its own, the batch sums them up.
				const quiet = files.length > 1;
				// The next files are read while one is saved and placed; reads not used by the end are stopped.
				const reading = new Map<number, Promise<ProcessedMediaAsset | null>>();
				const reasons = new Map<number, string>();
				const stopReads = new AbortController();
				const readSignal = AbortSignal.any([session.signal, stopReads.signal]);
				const readMedia = this.config.readMediaFile;
				const read = (index: number) => {
					if (!readMedia || reading.has(index) || this.config.isImportedMedia?.(files[index])) return;
					reading.set(index, readMedia({ file: files[index], signal: readSignal, quiet, onFailure: (reason) => reasons.set(index, reason) }));
				};

				try {
					// Sequential on purpose: each iteration reads getSceneTracks()
					// to decide placement (reuse empty main vs new track) and that
					// decision depends on the effects of prior inserts.
					for (const [index, file] of files.entries()) {
						if (session.signal.aborted || this.config.getSceneId() !== sceneId) break;
						if (quiet) for (let next = index; next < Math.min(files.length, index + 1 + readAheadFor(files, index)); next++) read(next);
						const existing = this.config.findImportedMedia?.(file, session);
						const processed = reading.get(index);
						reading.delete(index);
						if (existing && processed) void processed.then((asset) => asset && releaseMediaAssetUrls(asset), () => {});
						const createdAsset = existing ?? await this.config.importMediaFile({
							session, file, processed, quiet, onFailure: (reason) => reasons.set(index, reason),
						});
						const reason = createdAsset ? undefined : reasons.get(index);
						if (reason !== undefined && !session.signal.aborted) failed.push({ name: file.name, reason });
						if (session.signal.aborted) break;
						const imported = createdAsset && this.config.getMediaAssets().some(({ id }) => id === createdAsset.id);
						if (imported) (!isClipMedia(createdAsset) ? luts : existing ? reusedNames : assetNames).push(createdAsset.name);
						if (this.config.getSceneId() !== sceneId) break;
						if (!imported || !isClipMedia(createdAsset)) continue;

						const duration = toElementDurationTicks({
							seconds: createdAsset.duration,
						});

						const sceneTracks = this.config.getSceneTracks();
						const currentTime = this.config.getCurrentPlayheadTime();

						const reuseMainTrackId = emptyMainTakesDrop(sceneTracks, createdAsset.type) ? sceneTracks.main.id : null;

						if (reuseMainTrackId) {
							this.config.insertElement({
								placement: { mode: "explicit", trackId: reuseMainTrackId },
								element: buildElementFromMedia({
									mediaId: createdAsset.id,
									mediaType: createdAsset.type,
									name: createdAsset.name,
									duration,
									startTime: currentTime,
								}),
							});
							continue;
						}

						const dropTarget = computeDropTarget({
							elementType: createdAsset.type,
							mouseX,
							mouseY,
							tracks: sceneTracks,
							playheadTime: currentTime,
							isExternalDrop: true,
							elementDuration: duration,
							pixelsPerSecond: BASE_TIMELINE_PIXELS_PER_SECOND,
							zoomLevel: this.config.zoomLevel,
							getTrackExtraHeight: this.config.getTrackExtraHeight,
							frameRate: this.config.getActiveProjectFps(),
						});

						const trackType: TrackType =
							createdAsset.type === "audio" ? "audio" : "video";
						this.insertAtTarget({
							element: buildElementFromMedia({
								mediaId: createdAsset.id,
								mediaType: createdAsset.type,
								name: createdAsset.name,
								duration,
								startTime: dropTarget.xPosition,
							}),
							target: dropTarget,
							trackType,
						});
					}
				} finally {
					// Read ahead but not placed (the scene changed, the import was cancelled or failed): stop those
					// reads and give back their URLs.
					stopReads.abort();
					for (const pending of reading.values()) {
						void pending.then((asset) => asset && releaseMediaAssetUrls(asset), () => {});
					}
				}
				if (!session.signal.aborted && this.config.getSceneId() !== sceneId) {
					toast.info(getBrowserTranslator()("media.dropSceneChanged"));
				}
				return { uploadedCount: assetNames.length, assetNames, reusedNames, luts, failed };
			},
		});
	}
}
