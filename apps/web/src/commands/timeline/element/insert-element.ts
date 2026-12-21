import { getBrowserTranslator } from "@/i18n/browser";
import type { StaticMessageKey } from "@/i18n/translate";
import { Command, type CommandResult } from "@/commands/base-command";
import { EditorCore } from "@/core";
import type {
	CreateTimelineElement,
	SceneTracks,
	TimelineElement,
	TrackType,
} from "@/timeline";
import { generateUUID } from "@/utils/id";
import { requiresMediaId } from "@/timeline/element-utils";
import { finalPicture } from "@/media/light-version";
import { isModelFile } from "@/media/media-utils";
import type { MediaAsset } from "@/media/types";
import type { TCanvasSize, TProjectSettings } from "@/project/types";
import { DEFAULT_NEW_ELEMENT_DURATION } from "@/timeline/creation";
import { DEFAULT_FPS } from "@/fps/defaults";
import {
	frameRateHasWholeTicks,
	frameRateToFloat,
	getRaisedProjectFpsForImportedMedia,
	importedVideoProjectRate,
} from "@/fps/utils";
import { graphicsRegistry, registerDefaultGraphics } from "@/graphics";
import {
	applyPlacement,
	resolveTrackPlacement,
	validateElementTrackCompatibility,
} from "@/timeline/placement";
import { getTrackTypeForElement } from "@/timeline/placement/compatibility";
import { roundMediaTime } from "@/wasm";
import { toast } from "sonner";
import { MIN_GPU_CANVAS_DIMENSION, isValidCanvasSize } from "@/canvas/sizes";
import { getRendererLimits, rendererDevice } from "@/services/renderer/renderer-device";
import { fitSurfaceSize } from "@/services/renderer/scale";
import { settingsStillAt, UpdateProjectSettingsCommand } from "@/commands/project/update-project-settings";

type InsertElementPlacement =
	| { mode: "explicit"; trackId: string }
	| { mode: "auto"; trackType?: TrackType; insertIndex?: number }
	/** On a new track above the others of its kind, at exactly its start time. */
	| { mode: "newTrack" };

export interface InsertElementParams {
	element: CreateTimelineElement;
	placement: InsertElementPlacement;
	initializeFps?: boolean;
	/** The media whose frame and frame rate a still empty project takes, for a clip that shows it inside (a multicam clip). */
	sizeFrom?: string;
}

const INSERT_LABELS: Record<CreateTimelineElement["type"], StaticMessageKey> = {
	video: "history.add",
	image: "history.add",
	audio: "history.add",
	compound: "history.add",
	text: "history.addText",
	sticker: "history.addSticker",
	graphic: "history.addGraphic",
	effect: "history.addEffect",
};

export class InsertElementCommand extends Command {
	/** Named after what is added: a clip, text, a sticker, a graphic or an effect. */
	override readonly label: StaticMessageKey;
	private elementId: string;
	private savedState: SceneTracks | null = null;
	private targetTrackId: string | null = null;
	/** Project settings this insertion changed (first visual media sets canvas size and fps). */
	private savedSettings: Partial<TProjectSettings> | null = null;
	/** The settings it set in their place, for a Redo that moves only the scene changes. */
	private appliedSettings: Partial<TProjectSettings> | null = null;
	/**
	 * The Mix whose own frame the canvas size went to (a scene change), not the project's: it had no frame of
	 * its own before (one that has keeps it, see execute and setCanvasSize).
	 */
	private frameMixId: string | null = null;
	/** A canvas size waiting for the graphics to know their limits (see deferCanvasSize). */
	private pendingCanvas: TCanvasSize | undefined;
	private cancelCanvasSizing?: () => void;

	/** Id for a track this insertion creates, fixed so redo recreates the same track. */
	private readonly newTrackId = generateUUID();

	constructor({ element, placement, initializeFps = true, sizeFrom }: InsertElementParams) {
		super();
		// An icon from the Stickers panel is a graphic, but a sticker to the person who added it.
		this.label = element.type === "graphic" && element.definitionId === "icon" ? "history.addSticker" : INSERT_LABELS[element.type];
		this.elementId = generateUUID();
		this.element = element;
		this.placement = placement;
		this.initializeFps = initializeFps;
		this.sizeFrom = sizeFrom;
	}

	private element: CreateTimelineElement;
	private placement: InsertElementPlacement;
	private readonly initializeFps: boolean;
	private readonly sizeFrom: string | undefined;

	execute(): CommandResult | undefined {
		this.cancelCanvasSizing?.();
		// A run that inserts nothing leaves no settings of an earlier run behind (a batch forwards to it).
		this.savedSettings = null;
		this.appliedSettings = null;
		this.frameMixId = null;
		this.pendingCanvas = undefined;
		const editor = EditorCore.getInstance();
		this.savedState = editor.scenes.getActiveScene().tracks;

		if (!this.validateElementBasics({ element: this.element })) {
			return;
		}

		const totalElementsInTimeline =
			this.savedState.main.elements.length +
			this.savedState.overlay.reduce(
				(total, track) => total + track.elements.length,
				0,
			) +
			this.savedState.audio.reduce(
				(total, track) => total + track.elements.length,
				0,
			);
		const isFirstElement = totalElementsInTimeline === 0;

		const newElement = this.buildElement({ element: this.element });
		const updateResult = this.applyPlacementResult({
			tracks: this.savedState,
			element: newElement,
		});

		if (!updateResult) {
			return { changed: false };
		}

		const { updatedTracks, targetTrackId } = updateResult;
		this.targetTrackId = targetTrackId;

		const visualMediaId =
			newElement.type === "video" || newElement.type === "image" ? newElement.mediaId : this.sizeFrom;

		let deferredCanvasSize: TCanvasSize | undefined;
		if (isFirstElement && visualMediaId) {
			const mediaAssets = editor.media.getAssets();
			const { fps, canvasSizeChosen } = editor.project.getActive().settings;
			const asset = mediaAssets.find(
				(item: MediaAsset) => item.id === visualMediaId,
			);

			// A Mix made with its own frame (a 9:16 cut of a 16:9 project) keeps it, and a frame the person
			// picked for the project stays, in the main scene and in a Mix that shows it. The clip still sets
			// the frame rate below.
			const mix = editor.project.getActiveMix();
			const ownFrame = !!mix && !mix.isMain && !!mix.canvasSize;
			// A 3D model has no frame of its own: its size is only the square it is drawn in.
			const { width, height } = asset ? finalPicture(asset) : {};
			if (asset && width && height && !ownFrame && !canvasSizeChosen && !isModelFile(asset.file)) {
				const source = { width, height };
				const { maxSurfaceDimension } = getRendererLimits();
				if (isValidCanvasSize(source)) {
					if (maxSurfaceDimension === undefined && Math.max(source.width, source.height) > MIN_GPU_CANVAS_DIMENSION) {
						deferredCanvasSize = source;
					} else {
						this.setCanvasSize(editor, source, maxSurfaceDimension ?? MIN_GPU_CANVAS_DIMENSION);
					}
				}
			}

			const sourceFps = this.initializeFps ? firstClipFps({ asset, current: fps, mediaAssets }) : null;
			if (sourceFps) {
				this.savedSettings = { ...(this.savedSettings ?? {}), fps };
				this.appliedSettings = { ...(this.appliedSettings ?? {}), fps: sourceFps };
				editor.project.updateSettings({
					settings: { fps: sourceFps },
					pushHistory: false,
				});
			}
		}

		editor.timeline.updateTracks(updatedTracks);
		if (deferredCanvasSize) {
			this.pendingCanvas = deferredCanvasSize;
			this.deferCanvasSize(editor, deferredCanvasSize);
		}

		return {
			selection: {
				selectedElements: [
					{ trackId: targetTrackId, elementId: this.elementId },
				],
				selectedKeyframes: [],
				keyframeSelectionAnchor: null,
				selectedMaskPoints: null,
			},
		};
	}

	undo(): void {
		this.cancelCanvasSizing?.();
		if (this.savedState) {
			const editor = EditorCore.getInstance();
			editor.timeline.updateTracks(this.savedState);
			if (this.frameMixId) this.clearMixFrame(editor, this.frameMixId);
			// The Mix shows the project's frame again; the project gets back the rest.
			const settings = this.projectSettings(this.savedSettings);
			if (Object.keys(settings).length) {
				editor.project.updateSettings({
					settings,
					pushHistory: false,
				});
			}
		}
	}

	// After another tab's change came in, Undo and Redo move only the clip (a scene change); the project
	// settings the first clip set (canvas size, frame rate) are taken back and set again here, on the
	// project whichever Mix is open (see CommandManager.undo). A Mix's own canvas moves with the scenes.
	override changesProjectSettings(): boolean {
		return Object.keys(this.projectSettings(this.appliedSettings)).length > 0;
	}

	override undoOutsideScenes(): void {
		this.cancelCanvasSizing?.();
		// A frame that came once the graphics knew their limits is not among the step's scene changes.
		if (this.frameMixId && this.appliedSettings?.canvasSize) {
			this.clearMixFrame(EditorCore.getInstance(), this.frameMixId, this.appliedSettings.canvasSize);
		}
		const active = EditorCore.getInstance().project.getActiveOrNull();
		const applied = this.projectSettings(this.appliedSettings);
		const keys = Object.keys(applied) as (keyof TProjectSettings)[];
		if (!active || !keys.length) return;
		const saved = this.savedSettings ?? {};
		const back = settingsStillAt({ current: active.settings, expected: applied, next: Object.fromEntries(keys.map((key) => [key, saved[key]])), direction: "undo" });
		if (back) new UpdateProjectSettingsCommand(back, undefined, false, true).execute();
	}

	override redoOutsideScenes(): void {
		const editor = EditorCore.getInstance();
		const active = editor.project.getActiveOrNull();
		if (!active) return;
		const applied = this.projectSettings(this.appliedSettings);
		if (Object.keys(applied).length) {
			const again = settingsStillAt({ current: active.settings, expected: this.savedSettings ?? {}, next: applied, direction: "redo" });
			if (again) new UpdateProjectSettingsCommand(again, undefined, false, true).execute();
		}
		// A canvas size still waiting for the graphics when this was undone waits again; one that had come
		// then (not among the step's scene changes) is given to its Mix again.
		if (this.pendingCanvas) this.deferCanvasSize(editor, this.pendingCanvas);
		else if (this.frameMixId && this.appliedSettings?.canvasSize) this.giveMixFrame(editor, this.frameMixId, this.appliedSettings.canvasSize);
	}

	/** Project settings among `settings`: all but a canvas size that went to a Mix's own frame. */
	private projectSettings(settings: Partial<TProjectSettings> | null): Partial<TProjectSettings> {
		if (!settings || !this.frameMixId) return settings ?? {};
		const { canvasSize: _canvas, ...rest } = settings;
		return rest;
	}

	private setCanvasSize(editor: EditorCore, source: TCanvasSize, max: number) {
		const { originalCanvasSize, canvasSizeChosen } = editor.project.getActive().settings;
		const canvasSize = editor.project.getCanvasSize();
		// UpdateProjectSettingsCommand gives a canvas size to the open Mix when it is not the main one.
		const mix = editor.project.getActiveMix();
		this.pendingCanvas = undefined;
		// A Mix given a frame of its own while the size waited for the graphics keeps it, as does a frame
		// the person picked for the project meanwhile.
		if (mix && !mix.isMain && mix.canvasSize) return;
		if (canvasSizeChosen) return;
		this.frameMixId = mix && !mix.isMain ? mix.id : null;
		this.savedSettings = { ...this.savedSettings, canvasSize, originalCanvasSize };
		const next = fitSurfaceSize(source.width, source.height, max);
		if (next.width !== source.width || next.height !== source.height) {
			// Preserve MP4 compatibility when resizing an even-sized source.
			if (source.width % 2 === 0 && source.height % 2 === 0) {
				next.width = Math.max(2, 2 * Math.floor(next.width / 2));
				next.height = Math.max(2, 2 * Math.floor(next.height / 2));
			}
			toast.info(getBrowserTranslator()("canvas.fitDevice", { width: next.width, height: next.height }));
		}
		const applied = { canvasSize: next, ...(!originalCanvasSize ? { originalCanvasSize: next } : {}) };
		this.appliedSettings = { ...this.appliedSettings, ...applied };
		editor.project.updateSettings({ settings: applied, pushHistory: false });
	}

	/** Takes the Mix's own frame away (only when it is still `only`, when given). */
	private clearMixFrame(editor: EditorCore, id: string, only?: TCanvasSize) {
		const scenes = editor.scenes.getScenes();
		const mix = scenes.find((scene) => scene.id === id);
		if (!mix?.canvasSize) return;
		if (only && (mix.canvasSize.width !== only.width || mix.canvasSize.height !== only.height)) return;
		const { canvasSize: _frame, ...rest } = mix;
		editor.scenes.setScenes({ scenes: scenes.map((scene) => (scene === mix ? rest : scene)) });
	}

	/** Gives the Mix `canvasSize` as its own frame, when it has none. */
	private giveMixFrame(editor: EditorCore, id: string, canvasSize: TCanvasSize) {
		const scenes = editor.scenes.getScenes();
		const mix = scenes.find((scene) => scene.id === id);
		if (!mix || mix.canvasSize) return;
		editor.scenes.setScenes({ scenes: scenes.map((scene) => (scene === mix ? { ...mix, canvasSize: { ...canvasSize } } : scene)) });
	}

	private deferCanvasSize(editor: EditorCore, source: TCanvasSize) {
		const signal = editor.project.getSessionSignal();
		const settings = editor.project.getActive().settings;
		const tracks = editor.scenes.getActiveScene().tracks;
		const cancel = () => {
			unsubscribe();
			signal.removeEventListener("abort", cancel);
			this.cancelCanvasSizing = undefined;
		};
		const unsubscribe = rendererDevice.subscribe(() => {
			const { maxSurfaceDimension } = getRendererLimits();
			if (maxSurfaceDimension === undefined) return;
			cancel();
			// Later edits carry their own undo snapshots. Never resize the canvas underneath them.
			if (!signal.aborted && !editor.timeline.isPreviewActive() &&
				editor.project.getActiveOrNull()?.settings === settings &&
				editor.scenes.getActiveSceneOrNull()?.tracks === tracks) {
				this.setCanvasSize(editor, source, maxSurfaceDimension);
			}
		});
		this.cancelCanvasSizing = cancel;
		signal.addEventListener("abort", cancel, { once: true });
	}

	getElementId(): string {
		return this.elementId;
	}

	getTrackId(): string | null {
		return this.targetTrackId;
	}

	private buildElement({
		element,
	}: {
		element: CreateTimelineElement;
	}): TimelineElement {
		return {
			...element,
			id: this.elementId,
			startTime: element.startTime,
			trimStart: element.trimStart ?? 0,
			trimEnd: element.trimEnd ?? 0,
			duration:
				element.duration != null && element.duration > 0
					? element.duration
					: DEFAULT_NEW_ELEMENT_DURATION,
		} as TimelineElement;
	}

	private validateElementBasics({
		element,
	}: {
		element: CreateTimelineElement;
	}): boolean {
		if (requiresMediaId({ element }) && !("mediaId" in element)) {
			console.error("Element requires mediaId");
			return false;
		}

		if (
			element.type === "audio" &&
			element.sourceType === "library" &&
			!element.sourceUrl
		) {
			console.error("Library audio element must have sourceUrl");
			return false;
		}

		if (element.type === "sticker" && !element.stickerId) {
			console.error("Sticker element must have stickerId");
			return false;
		}

		if (element.type === "graphic") {
			registerDefaultGraphics();
			if (
				!element.definitionId ||
				!graphicsRegistry.has(element.definitionId)
			) {
				console.error("Graphic element must have a valid definitionId");
				return false;
			}
		}

		if (element.type === "text" && !element.params.content) {
			console.error("Text element must have content");
			return false;
		}

		if (element.type === "effect" && !element.effectType) {
			console.error("Effect element must have effectType");
			return false;
		}

		return true;
	}

	private applyPlacementResult({
		tracks,
		element,
	}: {
		tracks: SceneTracks;
		element: TimelineElement;
	}): { updatedTracks: SceneTracks; targetTrackId: string } | null {
		const placement = this.placement;
		const scenes = EditorCore.getInstance().scenes.getScenes();
		// Compound clips need a video or audio track depending on what they contain.
		const explicitTrack =
			placement.mode === "explicit"
				? [...tracks.overlay, tracks.main, ...tracks.audio].find(
						(track) => track.id === placement.trackId,
					)
				: undefined;
		const requiredTrackType =
			explicitTrack &&
			validateElementTrackCompatibility({ element, track: explicitTrack, scenes }).isValid
				? explicitTrack.type
				: getTrackTypeForElement({ element, scenes });

		if (
			placement.mode === "auto" &&
			placement.trackType &&
			placement.trackType !== requiredTrackType
		) {
			console.error(
				`${element.type} elements cannot be placed on ${placement.trackType} tracks`,
			);
			return null;
		}

		const placementResult = resolveTrackPlacement({
			tracks,
			trackType: requiredTrackType,
			timeSpans: [
				{
					startTime: element.startTime,
					duration: element.duration,
				},
			],
			strategy:
				placement.mode === "explicit"
					? { type: "explicit", trackId: placement.trackId }
					: placement.mode === "newTrack"
						? { type: "alwaysNew", position: "highest" }
						: { type: "firstAvailable" },
		});
		if (!placementResult) {
			if (placement.mode === "explicit") {
				const targetTrack =
					tracks.main.id === placement.trackId
						? tracks.main
						: (tracks.overlay.find((track) => track.id === placement.trackId) ??
							tracks.audio.find((track) => track.id === placement.trackId));
				if (!targetTrack) {
					console.error("Track not found:", placement.trackId);
					return null;
				}

				const validation = validateElementTrackCompatibility({
					element,
					track: targetTrack,
					scenes,
				});
				if (validation.errorMessage) console.error(validation.errorMessage);
			}

			return null;
		}

		const elementToPlace =
			placementResult.kind === "existingTrack"
				? {
						...element,
						startTime:
							placementResult.adjustedStartTime !== undefined
								? roundMediaTime({
										time: placementResult.adjustedStartTime,
									})
								: element.startTime,
					}
				: element;

		const appliedPlacement = applyPlacement({
			tracks,
			placementResult,
			elements: [elementToPlace],
			newTrackInsertIndexOverride:
				placement.mode === "auto" && typeof placement.insertIndex === "number"
					? placement.insertIndex
					: undefined,
			newTrackId: this.newTrackId,
		});
		if (!appliedPlacement) {
			return null;
		}

		return {
			updatedTracks: appliedPlacement.updatedTracks,
			targetTrackId: appliedPlacement.targetTrackId,
		};
	}
}

/** The frame rate a project takes from the first clip on its empty timeline; null: it keeps its own. */
export function firstClipFps({ asset, current, mediaAssets }: {
	asset: MediaAsset | undefined;
	current: TProjectSettings["fps"];
	mediaAssets: MediaAsset[];
}): TProjectSettings["fps"] | null {
	const fps = asset?.type === "video" ? finalPicture(asset).fps : undefined;
	const source = fps !== undefined ? importedVideoProjectRate(fps) : null;
	return source && shouldInitializeFps({ current, source, mediaAssets, hasVariableGifDelay: asset?.hasVariableGifDelay }) ? source : null;
}

function shouldInitializeFps({
	current,
	source,
	mediaAssets,
	hasVariableGifDelay,
}: {
	current: TProjectSettings["fps"];
	source: TProjectSettings["fps"];
	mediaAssets: MediaAsset[];
	hasVariableGifDelay?: boolean;
}): boolean {
	const currentRate = frameRateToFloat(current);
	const sourceRate = frameRateToFloat(source);
	// The average cadence can miss short GIF frames when used as the export sampling rate.
	if (hasVariableGifDelay && sourceRate < currentRate) return false;
	if (!frameRateHasWholeTicks(current) || sourceRate > currentRate) return true;
	if (sourceRate === currentRate || currentRate !== frameRateToFloat(DEFAULT_FPS)) return false;

	// A 30 fps import can have selected the default rate from an earlier setting.
	const fasterBinRate = getRaisedProjectFpsForImportedMedia({ currentFps: source, importedAssets: mediaAssets });
	return !fasterBinRate || frameRateToFloat(fasterBinRate) < currentRate;
}
