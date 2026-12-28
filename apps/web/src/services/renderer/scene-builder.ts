import { readPresetSettings } from "@/animation/presets";
import { isController } from "@/attach/controller";
import { elementsById, followOf } from "@/attach/follow";
import type { CompoundElement, ImageElement, SceneTracks, TScene, TimelineElement, TimelineTrack, VideoElement } from "@/timeline";
import { drawnLutIds, isEmptyPicture } from "@/timeline/element-media";
import { hasMotionBlur, shutterAngleOf } from "@/rendering/motion-blur";
import { readHeld } from "@/rendering/held";
import { readShakeSettings } from "@/rendering/shake";
import {
	CompoundCycleError,
	expandCompoundMainTrackMedia,
} from "@/timeline/compound";
import { tracksShownBy } from "@/multicam/angles";
import { slidesOnCanvas, transitionPartType } from "@/timeline/transition-link";
import { drawsMedia, getVisualTracksBottomToTop } from "@/timeline/visual-tracks";
import { CompoundNode } from "./nodes/compound-node";
import type { MediaAsset } from "@/media/types";
import { RootNode } from "./nodes/root-node";
import { VideoNode } from "./nodes/video-node";
import { Model3dNode } from "./nodes/model3d-node";
import { Space3dNode, SpaceModelNode } from "./nodes/space3d-node";
import { VisualNode } from "./nodes/visual-node";
import { CAMERA_3D_ID, type SceneCamera } from "@/space3d/camera";
import { type Place3d, readPlace3d } from "@/space3d/place";
import { LottieNode } from "./nodes/lottie-node";
import { isDrawnFile, isLottieFile, isModelFile } from "@/media/media-utils";
import { ImageNode } from "./nodes/image-node";
import { TextNode } from "./nodes/text-node";
import { StickerNode } from "./nodes/sticker-node";
import { GraphicNode } from "./nodes/graphic-node";
import { ColorNode } from "./nodes/color-node";
import { BlurBackgroundNode } from "./nodes/blur-background-node";
import { EffectLayerNode } from "./nodes/effect-layer-node";
import type { AnyBaseNode } from "./nodes/base-node";
import type { DrawnEffect } from "./nodes/visual-node";
import type { Effect } from "@/effects/types";
import { type LutFile, lutFileOf } from "@/effects/lut/lut-file";
import { type ScenePicture, scenePictureOf } from "@/space3d/scene-picture";
import { takesPicture } from "@/space3d/lights";
import type { ParamValues } from "@/params";
import { readPictureBox } from "@/media/picture-box";
import { markElementNodes } from "./transition-mix";
import type { TBackground, TCanvasSize } from "@/project/types";
import { DEFAULT_BACKGROUND_BLUR_INTENSITY } from "@/background/blur";
import {
	buildTransformFromParams,
	readBlendModeFromParams,
	readOpacityFromParams,
} from "@/rendering";

const PREVIEW_MAX_IMAGE_SIZE = 2048;

function getVisibleElements(track: TimelineTrack) {
	return track.elements.filter((element) => !("hidden" in element && element.hidden) && !isEmptyPicture(element));
}

function getVisibleSortedElements({ track }: { track: TimelineTrack }) {
	return getVisibleElements(track)
		.sort((a, b) => {
			if (a.startTime !== b.startTime) return a.startTime - b.startTime;
			return a.id.localeCompare(b.id);
		});
}

/** Whether the element is the flash or dip of a transition. */
function coversPicture(element: TimelineElement): boolean {
	const type = transitionPartType(element);
	return type === "flash" || type === "dip";
}

/**
 * The settings of a flash or dip that covers the picture at its size now: it was made to cover the canvas as it
 * was then, which may have changed since. One a person made another size keeps it.
 */
function coveringParams(params: ParamValues, { width, height }: TCanvasSize): ParamValues {
	const x = params["transform.scaleX"], y = params["transform.scaleY"];
	const base = Math.min(width, height);
	if (typeof x !== "number" || typeof y !== "number" || Math.min(x, y) !== 1 || (x === width / base && y === height / base)) return params;
	return { ...params, "transform.scaleX": width / base, "transform.scaleY": height / base };
}

/** The LUT the effect's settings name; none while none is chosen or its file is not in the project. */
function lutOf(params: ParamValues, mediaMap: Map<string, MediaAsset>): LutFile | undefined {
	const asset = typeof params.mediaId === "string" ? mediaMap.get(params.mediaId) : undefined;
	return asset?.type === "lut" ? lutFileOf(asset) : undefined;
}

/** The picture a light or the ground of a 3D scene names in its settings; none while none is chosen or its file is not a picture of the project. */
function pictureOf({ definitionId, params }: { definitionId: string; params: ParamValues }, mediaMap: Map<string, MediaAsset>): ScenePicture | undefined {
	if (!takesPicture(definitionId)) return undefined;
	const asset = typeof params.mediaId === "string" ? mediaMap.get(params.mediaId) : undefined;
	return asset?.type === "image" && !isDrawnFile(asset.file) ? scenePictureOf(asset) : undefined;
}

/** A clip's effects, those that use a LUT with its file. */
function effectsToDraw(effects: readonly Effect[] | undefined, mediaMap: Map<string, MediaAsset>): DrawnEffect[] {
	return (effects ?? []).map((effect) => {
		const lut = lutOf(effect.params, mediaMap);
		return lut ? { ...effect, lut } : effect;
	});
}

type BuildContext = {
	mediaMap: Map<string, MediaAsset>;
	canvasSize: TCanvasSize;
	isPreview?: boolean;
	scenes: TScene[];
	/** How long the shutter is open for the clips with motion blur. */
	shutterAngle: number;
	/** Compound scenes being built above this level; guards against cycles. */
	sceneStack: string[];
	/** The scene being built: "3d" puts its clips in one space. */
	space?: TScene["space"];
	/** Where that is seen from, if not from its camera. */
	view?: SceneCamera;
	/** All of the scene being built, hidden tracks too: a clip may be attached to one that is not shown. */
	scene: SceneTracks;
};

type ExportWindow = {
	tracks: SceneTracks;
	scenes: TScene[];
	/** Where the window starts (default 0), and where it ends. */
	rangeStart?: number;
	duration: number;
};

/** The visual media intersecting the export window, in each compound's local time. */
export function collectVisibleMedia(window: ExportWindow): (VideoElement | ImageElement)[] {
	return collectVisibleElements(window).filter((element) => element.type === "video" || element.type === "image");
}

/** The LUTs that color what the export window shows, compounds included; `name` is of the clip or layer that uses it. */
export function collectVisibleLuts(window: ExportWindow): { mediaId: string; name: string }[] {
	return collectVisibleElements(window).flatMap((element) => drawnLutIds(element).map((mediaId) => ({ mediaId, name: element.name })));
}

function collectVisibleElements({ tracks, scenes, rangeStart = 0, duration }: ExportWindow): TimelineElement[] {
	const byId = new Map(scenes.map((scene) => [scene.id, scene]));
	const shown: TimelineElement[] = [];
	const stack = new Set<string>();

	function visit(tracks: SceneTracks, start: number, end: number) {
		for (const track of getVisualTracksBottomToTop(tracks)) {
			for (const element of getVisibleElements(track)) {
				const from = Math.max(start, element.startTime);
				const to = Math.min(end, element.startTime + element.duration);
				if (from >= to) continue;
				shown.push(element);
				if (element.type === "compound") {
					const nested = byId.get(element.sceneId);
					if (!nested || stack.has(nested.id)) continue;
					const offset = element.trimStart - element.startTime;
					stack.add(nested.id);
					visit(tracksShownBy(nested, element), from + offset, to + offset);
					stack.delete(nested.id);
				}
			}
		}
	}

	visit(tracks, rangeStart, duration);
	return shown;
}

/**
 * When a picture should show: the spans (root ticks, [from, to)) where a video, image, sticker or
 * text clip is on a visible track, compounds included. Effects and shapes are left out: they can be
 * black on purpose.
 */
export function pictureSpans({ tracks, scenes, duration }: {
	tracks: SceneTracks;
	scenes: TScene[];
	duration: number;
}): Array<[number, number]> {
	const byId = new Map(scenes.map((scene) => [scene.id, scene]));
	const spans: Array<[number, number]> = [];
	const stack = new Set<string>();

	// `shift` turns root time into this level's time.
	function visit(tracks: SceneTracks, start: number, end: number, shift: number) {
		for (const track of getVisualTracksBottomToTop(tracks)) {
			for (const element of getVisibleElements(track)) {
				const from = Math.max(start, element.startTime);
				const to = Math.min(end, element.startTime + element.duration);
				if (from >= to) continue;
				if (element.type === "video" || element.type === "image" || element.type === "sticker" || element.type === "text") {
					spans.push([from - shift, to - shift]);
				} else if (element.type === "compound") {
					const nested = byId.get(element.sceneId);
					if (!nested || stack.has(nested.id)) continue;
					const offset = element.trimStart - element.startTime;
					stack.add(nested.id);
					visit(tracksShownBy(nested, element), from + offset, to + offset, shift + offset);
					stack.delete(nested.id);
				}
			}
		}
	}

	visit(tracks, 0, duration, 0);
	return spans;
}

function buildCompoundNode({
	element,
	context,
}: {
	element: CompoundElement;
	context: BuildContext;
}): CompoundNode | null {
	const scene = context.scenes.find((s) => s.id === element.sceneId);
	if (!scene) return null;
	if (context.sceneStack.includes(scene.id)) {
		console.warn(new CompoundCycleError(scene.id).message);
		return null;
	}

	const content = new RootNode({ duration: element.sourceDuration ?? element.duration });
	for (const node of buildTrackNodes({
		tracks: getVisualTracksBottomToTop(slidesOnCanvas(tracksShownBy(scene, element), context.canvasSize)),
		context: { ...context, sceneStack: [...context.sceneStack, scene.id], space: scene.space, view: undefined, scene: slidesOnCanvas(scene.tracks, context.canvasSize) },
	})) {
		content.add(node);
	}

	return new CompoundNode({
		content,
		duration: element.duration,
		timeOffset: element.startTime,
		trimStart: element.trimStart,
		trimEnd: element.trimEnd,
		transform: buildTransformFromParams({ params: element.params }),
		shake: readShakeSettings(element.params),
		held: readHeld(element.params),
		presets: readPresetSettings(element.params),
		animations: element.animations,
		opacity: readOpacityFromParams({ params: element.params }),
		blendMode: readBlendModeFromParams({ params: element.params }),
		masks: element.masks ?? [],
	});
}

/** A model is not turned to the camera: only a card lies flat to it. */
function placeIn3d(node: VisualNode | TextNode, { params }: TimelineElement): Place3d {
	const place = readPlace3d(params);
	return node instanceof SpaceModelNode ? { ...place, faceCamera: false } : place;
}

function buildTrackNodes({
	tracks,
	context,
}: {
	tracks: TimelineTrack[];
	context: BuildContext;
}): AnyBaseNode[] {
	const { mediaMap, canvasSize, isPreview, space } = context;
	const nodes: AnyBaseNode[] = [];

	for (const track of tracks) {
		const elements = getVisibleSortedElements({ track });

		for (const element of elements) {
			const first = nodes.length;
			buildElementNodes(element);
			// Every node of the clip knows its id, and a mixed transition part what it mixes into.
			const made = nodes.slice(first);
			markElementNodes(made, element);
			const follow = followOf(element, () => elementsById(context.scene));
			if (follow) for (const node of made) if (node instanceof VisualNode || node instanceof TextNode) node.params.follow = follow;
			if (hasMotionBlur(element.params)) for (const node of made) if (node instanceof VisualNode || node instanceof TextNode) node.params.shutterAngle = context.shutterAngle;
			// A flash or dip of a transition stays flat: it covers the whole picture, wherever the camera is.
			if (space !== "3d" || coversPicture(element)) continue;
			for (const node of made) {
				if (node instanceof VisualNode || node instanceof TextNode) node.params.place3d = placeIn3d(node, element);
			}
		}
	}

	if (space !== "3d" || nodes.length === 0) return nodes;
	const scene = new Space3dNode(context.view);
	for (const node of nodes) scene.add(node);
	return [scene];

	function buildElementNodes(element: TimelineTrack["elements"][number]): void {
		if (element.type === "compound") {
			const node = buildCompoundNode({ element, context });
			if (node) nodes.push(node);
			return;
		}

		if (element.type === "effect") {
			nodes.push(
				new EffectLayerNode({
					effectType: element.effectType,
					effectParams: element.params,
					lut: lutOf(element.params, mediaMap),
					animations: element.animations,
					timeOffset: element.startTime,
					duration: element.duration,
				}),
			);
			return;
		}

		if (element.type === "video" || element.type === "image") {
			const mediaAsset = mediaMap.get(element.mediaId);
			if (!drawsMedia(element, mediaAsset)) {
				return;
			}

			if (element.type === "video" && mediaAsset.type === "video") {
				nodes.push(
					new VideoNode({
						mediaId: mediaAsset.id,
						url: mediaAsset.url,
						file: mediaAsset.file,
						duration: element.duration,
						timeOffset: element.startTime,
						trimStart: element.trimStart,
						trimEnd: element.trimEnd,
						retime: element.retime,
						transform: buildTransformFromParams({ params: element.params }),
						shake: readShakeSettings(element.params),
						held: readHeld(element.params),
						presets: readPresetSettings(element.params),
						animations: element.animations,
						opacity: readOpacityFromParams({ params: element.params }),
						blendMode: readBlendModeFromParams({ params: element.params }),
						effects: effectsToDraw(element.effects, mediaMap),
						masks: element.masks ?? [],
					}),
				);
			}
			if (element.type === "image" && mediaAsset.type === "image" && isModelFile(mediaAsset.file)) {
				nodes.push(new (space === "3d" ? SpaceModelNode : Model3dNode)({
					mediaId: mediaAsset.id, file: mediaAsset.file, params: element.params,
					duration: element.duration, timeOffset: element.startTime,
					trimStart: element.trimStart, trimEnd: element.trimEnd,
					transform: buildTransformFromParams({ params: element.params }),
					shake: readShakeSettings(element.params),
					held: readHeld(element.params),
					presets: readPresetSettings(element.params),
					animations: element.animations, opacity: readOpacityFromParams({ params: element.params }),
					blendMode: readBlendModeFromParams({ params: element.params }),
					effects: effectsToDraw(element.effects, mediaMap), masks: element.masks ?? [],
				}));
			} else if (element.type === "image" && mediaAsset.type === "image" && isLottieFile(mediaAsset.file)) {
				nodes.push(new LottieNode({
					mediaId: mediaAsset.id, file: mediaAsset.file, width: mediaAsset.width ?? 512, height: mediaAsset.height ?? 512,
					duration: element.duration, timeOffset: element.startTime,
					trimStart: element.trimStart, trimEnd: element.trimEnd,
					transform: buildTransformFromParams({ params: element.params }),
					shake: readShakeSettings(element.params),
					held: readHeld(element.params),
					presets: readPresetSettings(element.params),
					animations: element.animations, opacity: readOpacityFromParams({ params: element.params }),
					blendMode: readBlendModeFromParams({ params: element.params }),
					effects: effectsToDraw(element.effects, mediaMap), masks: element.masks ?? [],
				}));
			} else if (element.type === "image" && mediaAsset.type === "image") {
				nodes.push(
					new ImageNode({
						mediaId: mediaAsset.id,
						url: mediaAsset.url,
						duration: element.duration,
						timeOffset: element.startTime,
						trimStart: element.trimStart,
						trimEnd: element.trimEnd,
						transform: buildTransformFromParams({ params: element.params }),
						shake: readShakeSettings(element.params),
						held: readHeld(element.params),
						presets: readPresetSettings(element.params),
						animations: element.animations,
						opacity: readOpacityFromParams({ params: element.params }),
						blendMode: readBlendModeFromParams({ params: element.params }),
						effects: effectsToDraw(element.effects, mediaMap),
						masks: element.masks ?? [],
						box: readPictureBox(element.params),
						...(isPreview && {
							maxSourceSize: PREVIEW_MAX_IMAGE_SIZE,
						}),
					}),
				);
			}
		}

		if (element.type === "text") {
			nodes.push(
				new TextNode({
					...element,
					transform: buildTransformFromParams({ params: element.params }),
					opacity: readOpacityFromParams({ params: element.params }),
					blendMode: readBlendModeFromParams({ params: element.params }),
					canvasCenter: { x: canvasSize.width / 2, y: canvasSize.height / 2 },
					canvasHeight: canvasSize.height,
					textBaseline: "middle",
					effects: effectsToDraw(element.effects, mediaMap),
				}),
			);
		}

		if (element.type === "sticker") {
			nodes.push(
				new StickerNode({
					stickerId: element.stickerId,
					intrinsicWidth: element.intrinsicWidth,
					intrinsicHeight: element.intrinsicHeight,
					duration: element.duration,
					timeOffset: element.startTime,
					trimStart: element.trimStart,
					trimEnd: element.trimEnd,
					transform: buildTransformFromParams({ params: element.params }),
					shake: readShakeSettings(element.params),
					held: readHeld(element.params),
					presets: readPresetSettings(element.params),
					animations: element.animations,
					opacity: readOpacityFromParams({ params: element.params }),
					blendMode: readBlendModeFromParams({ params: element.params }),
					effects: effectsToDraw(element.effects, mediaMap),
					masks: element.masks ?? [],
				}),
			);
		}

		if (element.type === "graphic" && !isController(element)) {
			const params = coversPicture(element) ? coveringParams(element.params, canvasSize) : element.params;
			nodes.push(
				new GraphicNode({
					definitionId: element.definitionId,
					params,
					picture: pictureOf(element, mediaMap),
					duration: element.duration,
					timeOffset: element.startTime,
					trimStart: element.trimStart,
					trimEnd: element.trimEnd,
					transform: buildTransformFromParams({ params }),
					shake: readShakeSettings(params),
					held: readHeld(params, element.definitionId === CAMERA_3D_ID ? "camera" : "clip"),
					presets: readPresetSettings(params),
					animations: element.animations,
					opacity: readOpacityFromParams({ params }),
					blendMode: readBlendModeFromParams({ params }),
					effects: effectsToDraw(element.effects, mediaMap),
					masks: element.masks ?? [],
				}),
			);
		}
	}
}

function buildBlurBackgroundNodes({
	track,
	mediaMap,
	blurIntensity,
	scenes,
}: {
	track: TimelineTrack | undefined;
	mediaMap: Map<string, MediaAsset>;
	blurIntensity: number;
	scenes: TScene[];
}): AnyBaseNode[] {
	if (!track) {
		return [];
	}

	const nodes: AnyBaseNode[] = [];
	// A compound clip on the main track blurs the media of its nested main track.
	const elements = expandCompoundMainTrackMedia({
		elements: getVisibleSortedElements({ track }),
		scenes,
	});

	for (const element of elements) {
		if (element.type !== "video" && element.type !== "image") {
			continue;
		}

		const mediaAsset = mediaMap.get(element.mediaId);
		// A 3D model or a Lottie has no picture in its file to blur: it gets no backdrop.
		if (
			!mediaAsset?.file ||
			!mediaAsset?.url ||
			(mediaAsset.type !== "video" && mediaAsset.type !== "image") ||
			isDrawnFile(mediaAsset.file)
		) {
			continue;
		}

		nodes.push(
			new BlurBackgroundNode({
				mediaId: mediaAsset.id,
				url: mediaAsset.url,
				file: mediaAsset.file,
				mediaType: mediaAsset.type,
				duration: element.duration,
				timeOffset: element.startTime,
				trimStart: element.trimStart,
				trimEnd: element.trimEnd,
				retime: element.type === "video" ? element.retime : undefined,
				blurIntensity,
			}),
		);
	}

	return nodes;
}

export type BuildSceneParams = {
	canvasSize: TCanvasSize;
	tracks: SceneTracks;
	mediaAssets: MediaAsset[];
	duration: number;
	background: TBackground;
	isPreview?: boolean;
	/** All project scenes, so compound clips can find their nested scene. */
	scenes?: TScene[];
	/** `space` of the scene the tracks are from: a 3D scene draws the same opened as inside its compound clip. */
	space?: TScene["space"];
	/** The open 3D scene seen from elsewhere than its camera: for the preview only. */
	view?: SceneCamera;
	/** The project's setting (rendering/motion-blur.ts). */
	shutterAngle?: number;
};

export function buildScene({
	canvasSize,
	tracks,
	mediaAssets,
	duration,
	background,
	isPreview,
	scenes = [],
	space,
	view,
	shutterAngle,
}: BuildSceneParams) {
	const rootNode = new RootNode({ duration });
	const mediaMap = new Map(mediaAssets.map((m) => [m.id, m]));
	const mainTrack = tracks.main.hidden ? undefined : tracks.main;

	const slid = slidesOnCanvas(tracks, canvasSize);
	const allNodes = buildTrackNodes({
		tracks: getVisualTracksBottomToTop(slid),
		context: { mediaMap, canvasSize, isPreview, scenes, sceneStack: [], space, view, scene: slid, shutterAngle: shutterAngleOf({ shutterAngle }) },
	});

	if (background.type === "blur") {
		const blurNodes = buildBlurBackgroundNodes({
			track: mainTrack,
			mediaMap,
			blurIntensity:
				background.blurIntensity ?? DEFAULT_BACKGROUND_BLUR_INTENSITY,
			scenes,
		});
		for (const node of blurNodes) {
			rootNode.add(node);
		}
	} else if (
		background.type === "color" &&
		background.color !== "transparent"
	) {
		rootNode.add(new ColorNode({ color: background.color }));
	}

	for (const node of allNodes) {
		rootNode.add(node);
	}

	return rootNode;
}
