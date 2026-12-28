import { NO_PRESET_LAYER, type PresetLayer, presetLayerAt, readPresetSettings } from "@/animation/presets";
import { TICKS_PER_SECOND, mediaTimeToSeconds, roundMediaTime } from "@/wasm";
import { getElementLocalTime } from "@/animation";
import { resolveEffectParamsAtTime } from "@/animation/effect-param-channel";
import {
	buildGaussianBlurPasses,
	intensityToSigma,
} from "@/effects/definitions/blur";
import { effectsRegistry, inRunOrder, resolveEffectPasses } from "@/effects";
import type { EffectPass } from "@/effects/types";
import type { LutFile } from "@/effects/lut/lut-file";
import type { ScenePicture } from "@/space3d/scene-picture";
import { usesPicture } from "@/space3d/lights";
import { getSourceTimeAtClipTime } from "@/retime";
import {
	DEFAULT_GRAPHIC_SOURCE_SIZE,
	resolveGraphicElementParamsAtTime,
} from "@/graphics";
import {
	buildTextBackgroundFromElement,
	getTextMeasurementContext,
	measureTextElement,
} from "@/text/measure-element";
import { resolveColorAtTime, resolveOpacityAtTime } from "@/animation/values";
import { carryTransform } from "@/attach/follow";
import { drawnMasks } from "@/masks/modes";
import { resolveTransformAtTime } from "@/rendering/animation-values";
import type { Transform } from "@/rendering";
import { applyHeld, readHeld } from "@/rendering/held";
import { applyShake, readShakeSettings } from "@/rendering/shake";
import { waitWithAbort } from "@/utils/abort";
import type { CanvasRenderer } from "./canvas-renderer";
import { hasChangingMasks, masksChange } from "./compositor/clip-mask";
import { type ClipMoment, momentShares, placeOnOutput, PROBE_SHARES, shutterTime, travel } from "./motion-moments";
import { type Pose, poseTravel, sceneShares } from "./space-moments";
import { proxyTime, type ProxyInfo } from "@/services/proxies/mapping";
import type { VideoCache } from "@/services/video-cache/service";
import type { AnyBaseNode } from "./nodes/base-node";
import {
	BlurBackgroundNode,
	type BackdropSource,
	type ResolvedBlurBackgroundNodeState,
} from "./nodes/blur-background-node";
import {
	EffectLayerNode,
	type ResolvedEffectLayerNodeState,
} from "./nodes/effect-layer-node";
import {
	GraphicNode,
	type ResolvedGraphicNodeState,
} from "./nodes/graphic-node";
import { Model3dNode } from "./nodes/model3d-node";
import { LottieNode } from "./nodes/lottie-node";
import { loadLottieTools } from "@/lottie/lottie-tools";
import { LOTTIE_MAX_RENDER_SIZE, lottieRenderSize } from "@/lottie/lottie-file";
import { CompoundNode } from "./nodes/compound-node";
import { loadModelTools, modelRenderSize } from "@/model3d/graphics";
import { modelParamsAt } from "@/model3d/params-at-time";
import { modelSourceSeconds } from "@/model3d/animation-time";
import { resolveAnimationPathValueAtTime, resolveGraphicParamsAtTime } from "@/animation";
import { ImageNode, loadImageSource } from "./nodes/image-node";
import { getRendererLimits } from "./renderer-device";
import { StickerNode, loadStickerSource } from "./nodes/sticker-node";
import { TextNode, type ResolvedTextNodeState } from "./nodes/text-node";
import { is3dText } from "@/text3d/params";
import { text3dState } from "@/text3d/state";
import { VideoNode } from "./nodes/video-node";
import { isOffTime } from "./nodes/timed";
import { resolveMixProgress } from "./transition-mix";
import { VisualNode } from "./nodes/visual-node";
import type {
	DrawnEffect,
	ResolvedPlace3d,
	ResolvedVisualNodeState,
	ResolvedVisualSourceNodeState,
	SpaceMoment,
	VisualNodeParams,
} from "./nodes/visual-node";
import type { ParamValues } from "@/params";
import { type ResolvedSpaceModelState, Space3dNode, SpaceModelNode } from "./nodes/space3d-node";
import type { Place3d } from "@/space3d/place";
import { place3dAt } from "@/space3d/place-at-time";
import { model3dState } from "@/model3d/state";
import type { MediaFile } from "@/media/media-file";

type ResolveContext = {
	renderer: CanvasRenderer;
	time: number;
	signal?: AbortSignal;
	proxies?: ReadonlyMap<string, { info: ProxyInfo; file: MediaFile }>;
	onProxyUnavailable?: (key: string) => void;
	/** Playing or scrubbing: a moving clip with motion blur is drawn at fewer moments. */
	quick?: boolean;
	/** One of them would be drawn at more moments when not `quick`. */
	onReduced?: () => void;
};

function visitVisibleVideos(root: AnyBaseNode, time: number, onVideo: (node: VideoNode | BlurBackgroundNode, time: number) => void) {
	function visit(node: AnyBaseNode, at: number) {
		if (node instanceof CompoundNode || node instanceof VideoNode ||
			(node instanceof BlurBackgroundNode && node.params.mediaType === "video")) {
			const { timeOffset, duration } = node.params;
			if (at < timeOffset || at >= timeOffset + duration) return;
			if (node instanceof CompoundNode) {
				visit(node.params.content, at - timeOffset + node.params.trimStart);
				return;
			}
			onVideo(node, at);
		}
		for (const child of node.children) visit(child, at);
	}
	visit(root, time);
}

export function visibleVideoNodes(root: AnyBaseNode, time: number): Set<AnyBaseNode> {
	const result = new Set<AnyBaseNode>();
	visitVisibleVideos(root, time, node => result.add(node));
	return result;
}

/** A video that shows, with the moment of its file (seconds) it shows at `time`, or `later` (ticks) on. */
export type ShownVideo = { mediaId: string; file: MediaFile; seconds: number; secondsAt: (later: number) => number };

export function shownVideos(root: AnyBaseNode, time: number): ShownVideo[] {
	const result: ShownVideo[] = [];
	visitVisibleVideos(root, time, ({ params }, at) => {
		if (!("file" in params)) return;
		const secondsAt = (later: number) => videoSourceSeconds(params, at - params.timeOffset + later);
		result.push({ mediaId: params.mediaId, file: params.file, seconds: secondsAt(0), secondsAt });
	});
	return result;
}

/**
 * The videos that start to show after `time` and up to `until`, in order: when (ticks of the root's time) and
 * from which moment of their file. A clip that goes on where one that shows before it ends (a split) is left
 * out: the same decoder plays on.
 */
export function startingVideos(root: AnyBaseNode, time: number, until: number): { at: number; file: MediaFile; seconds: number }[] {
	const spans: { start: number; end: number; file: MediaFile; from: number; to: number }[] = [];
	/** `shift`: the node's time minus the root's. */
	function visit(node: AnyBaseNode, shift: number, from: number, to: number) {
		if (node instanceof CompoundNode || node instanceof VideoNode || (node instanceof BlurBackgroundNode && node.params.mediaType === "video")) {
			const { params } = node;
			const start = Math.max(from, params.timeOffset - shift);
			const end = Math.min(to, params.timeOffset + params.duration - shift);
			if (end <= start || end < time || start > until) return;
			if (node instanceof CompoundNode) return visit(node.params.content, shift - params.timeOffset + params.trimStart, start, end);
			if ("file" in params) {
				const secondsAt = (at: number) => videoSourceSeconds(params, at + shift - params.timeOffset);
				spans.push({ start, end, file: params.file, from: secondsAt(start), to: secondsAt(end) });
			}
		}
		for (const child of node.children) visit(child, shift, from, to);
	}
	visit(root, 0, -Infinity, Infinity);
	return spans.filter(({ start, file, from }) => start > time && !spans.some((other) => other.file === file && other.end === start && Math.abs(other.to - from) < 1e-3))
		.map(({ start, file, from }) => ({ at: start, file, seconds: from }))
		.sort((a, b) => a.at - b.at);
}

export async function preparePreviewOriginals(
	node: AnyBaseNode, time: number, cache: VideoCache, signal: AbortSignal, proxies: NonNullable<ResolveContext["proxies"]>,
) {
	const seeks: { file: MediaFile; time: number }[] = [];
	let hasProxy = false;
	visitVisibleVideos(node, time, (video, at) => {
		const { params } = video;
		if (!("file" in params)) return;
		hasProxy ||= proxies.get(params.mediaId)?.file === params.file;
		seeks.push({
			file: params.file,
			time: videoSourceSeconds(params, at - params.timeOffset),
		});
	});
	if (!hasProxy) return false;
	const frames = await Promise.allSettled(seeks.map(seek => cache.prepareFrame({ ...seek, signal })));
	return !signal.aborted && frames.every(frame => frame.status === "fulfilled" && frame.value);
}

function videoSourceSeconds(
	{ trimStart, retime }: Pick<VideoNode["params"], "trimStart" | "retime">,
	clipTime: number,
) {
	const time = trimStart + getSourceTimeAtClipTime({ clipTime, trimStart, retime });
	return mediaTimeToSeconds({ time: roundMediaTime({ time }) });
}

/**
 * A 3D scene a model starts to show in, or a model on its own that does: when (ticks of the root's time), and
 * what time it then is in the scene, or where that model is. `key` is the same in a tree built anew while the same things are in the scene.
 */
export type SceneStart = { at: number; scene: Space3dNode | Model3dNode; local: number; key: string };

/** The 3D scenes in which a model starts to show after `time` and up to `until`, and the models on their own that do, in order. */
export function startingScenes(root: AnyBaseNode, time: number, until: number): SceneStart[] {
	const found: SceneStart[] = [];
	/** `shift`: the node's time minus the root's. */
	function visit(node: AnyBaseNode, shift: number, from: number, to: number) {
		if (node instanceof CompoundNode) {
			const { timeOffset, duration, trimStart, content } = node.params;
			const start = Math.max(from, timeOffset - shift);
			const end = Math.min(to, timeOffset + duration - shift);
			if (end > start && end >= time && start <= until) visit(content, shift - timeOffset + trimStart, start, end);
			return;
		}
		const startOf = ({ params: { timeOffset, duration } }: Model3dNode | SpaceModelNode) => {
			const at = Math.max(from, timeOffset - shift);
			return at > time && at <= until && at < Math.min(to, timeOffset + duration - shift) ? [at] : [];
		};
		if (node instanceof Model3dNode) {
			// With other settings (its shading, its shadow) it has other shaders to wait for.
			for (const at of startOf(node)) found.push({ at, scene: node, local: at + shift, key: JSON.stringify([at + shift, node.params.mediaId, node.params.params]) });
		}
		if (node instanceof Space3dNode) {
			const starts = node.children.flatMap((child) => (child instanceof SpaceModelNode ? startOf(child) : []));
			if (starts.length) {
				const inIt = node.children.map((child) => (child instanceof SpaceModelNode ? child.params.mediaId : child instanceof GraphicNode ? child.params.definitionId : child instanceof TextNode ? child.params.id : ""));
				for (const at of new Set(starts)) found.push({ at, scene: node, local: at + shift, key: [at + shift, ...inIt].join() });
			}
		}
		for (const child of node.children) visit(child, shift, from, to);
	}
	visit(root, 0, -Infinity, Infinity);
	return found.sort((a, b) => a.at - b.at);
}

export async function resolveRenderTree({
	node,
	renderer,
	time,
	signal,
	...options
}: {
	node: AnyBaseNode;
	renderer: CanvasRenderer;
	time: number;
	signal?: AbortSignal;
} & Pick<ResolveContext, "proxies" | "onProxyUnavailable" | "quick" | "onReduced">): Promise<void> {
	await resolveNode({ node, context: { renderer, time, signal, ...options } });
}

async function resolveNode({
	node,
	context,
}: {
	node: AnyBaseNode;
	context: ResolveContext;
}): Promise<void> {
	context.signal?.throwIfAborted();
	for (const lut of unreadLuts(node)) await readMediaSource(lut.mediaId, context, () => lut.read());
	const picture = unreadPicture(node, context.time);
	if (picture) await readMediaSource(picture.mediaId, context, () => picture.read());
	if (node instanceof CompoundNode) {
		await resolveCompoundNode({ node, context });
		return;
	}

	if (node instanceof VideoNode) {
		node.resolved = await resolveVideoNode({ node, context });
	} else if (node instanceof Model3dNode) {
		node.resolved = await resolveModel3dNode({ node, context });
	} else if (node instanceof SpaceModelNode) {
		node.resolved = await resolveSpaceModelNode({ node, context });
	} else if (node instanceof LottieNode) {
		node.resolved = await resolveLottieNode({ node, context });
	} else if (node instanceof ImageNode) {
		node.resolved = await resolveImageNode({ node, context });
	} else if (node instanceof StickerNode) {
		node.resolved = await resolveStickerNode({ node, context });
	} else if (node instanceof GraphicNode) {
		node.resolved = resolveGraphicNode({ node, context });
	} else if (node instanceof TextNode) {
		node.resolved = resolveTextNode({ node, context });
		// three.js is loaded with the first 3D thing a timeline draws.
		if (node.resolved?.solid) await waitWithAbort(loadModelTools(), context.signal);
	} else if (node instanceof BlurBackgroundNode) {
		node.resolved = await resolveBlurBackgroundNode({ node, context });
	} else if (node instanceof EffectLayerNode) {
		node.resolved = resolveEffectLayerNode({ node, context });
	}
	resolveMixProgress(node, context.time, context.renderer.fps);

	const pending: Promise<void>[] = [];
	for (const child of node.children) {
		// A long timeline or a caption track can hold thousands of clips, but only the ones shown now
		// need asynchronous work. An off-time clip lets go of what it showed in the last frame and is
		// skipped; a compound also lets go of its nested video frames, as when it ends in its resolver.
		if (isOffTime(child, context.time)) {
			if (child instanceof CompoundNode) clearCompoundVideoFrames(child);
			child.resolved = null;
			continue;
		}
		pending.push(resolveNode({ node: child, context }));
	}
	if (node instanceof Space3dNode) node.shares = [];
	if (!pending.length) return;
	// The 3D code draws a 3D scene, also one with only flat clips in it.
	if (node instanceof Space3dNode) pending.push(waitWithAbort(loadModelTools(), context.signal).then(() => undefined));
	// Finish all reads before the renderer can recycle frame surfaces, even when one fails.
	const results = await Promise.allSettled(pending);
	for (const result of results) {
		if (result.status === "rejected") throw result.reason;
	}
	if (node instanceof Space3dNode) {
		const { shares, reduced } = sceneShares(node, context.renderer, context.quick);
		node.shares = shares;
		if (reduced) context.onReduced?.();
	}
}

/** The picture a light or the ground of a 3D scene needs at this time and has not read yet: the first frame lit by it waits for it. */
function unreadPicture(node: AnyBaseNode, time: number): ScenePicture | undefined {
	if (!(node instanceof GraphicNode) || !node.params.picture || node.params.picture.pixels) return undefined;
	const { picture, params, timeOffset, duration } = node.params;
	if (time < timeOffset || time >= timeOffset + duration) return undefined;
	// A light whose room is no photo, and a dry ground, leave it unread.
	return usesPicture(node.params.definitionId, params) ? picture : undefined;
}

/** The LUTs the node's effects use that are not read yet: the first frame that shows one waits for it. */
function unreadLuts(node: AnyBaseNode): LutFile[] {
	const luts = node instanceof EffectLayerNode ? [node.params.lut]
		: node instanceof VisualNode || node instanceof TextNode ? (node.params.effects ?? []).map((effect: DrawnEffect) => (effect.enabled ? effect.lut : undefined))
			: [];
	return luts.filter((lut: LutFile | undefined): lut is LutFile => lut !== undefined && !lut.cube);
}

function resolveEffectPassGroups({
	effects,
	animations,
	localTime,
	clock = localTime,
	width,
	height,
}: {
	effects: DrawnEffect[] | undefined;
	animations: VisualNodeParams["animations"];
	localTime: number;
	/** The clip's time for what moves by itself (grain, a glitch): the frame's at all of its moments, else it would average out. */
	clock?: number;
	width: number;
	height: number;
}): EffectPass[][] {
	return inRunOrder(effects ?? [])
		.filter((effect) => effect.enabled)
		.map((effect) => {
			const definition = effectsRegistry.get(effect.type);
			const resolvedParams = resolveEffectParamsAtTime({
				effectId: effect.id,
				params: effect.params,
				definitions: definition.params,
				animations,
				localTime,
			});
			return resolveEffectPasses({
				definition,
				effectParams: resolvedParams,
				width,
				height,
				time: clock / TICKS_PER_SECOND,
				lut: effect.lut?.cube,
			});
		})
		// An effect that changes nothing right now (for example a blur of 0) has no passes; the GPU
		// compositor refuses an empty group.
		.filter((passes) => passes.length > 0);
}

type VisualStateOptions = {
	params: VisualNodeParams;
	context: ResolveContext;
	sourceWidth: number;
	sourceHeight: number;
	placement?: ReturnType<typeof resolveVisualPlacement>;
};

function resolveVisualState(options: VisualStateOptions): ResolvedVisualNodeState | null {
	const state = visualStateAt(options);
	const { params, context, sourceWidth, sourceHeight } = options;
	const timeAt = shutterOf({ ...params, start: params.timeOffset }, context);
	if (!state || !timeAt) return state;
	if (params.place3d) {
		// Its effects stay as they are at the frame's own time.
		const bare = { ...params, effects: undefined };
		return { ...state, atShare: (share) => visualStateAt({ params: bare, context: { ...context, time: timeAt(share) }, sourceWidth, sourceHeight }) };
	}
	const { width: canvasWidth, height: canvasHeight } = context.renderer;
	const contain = Math.min(canvasWidth / sourceWidth, canvasHeight / sourceHeight);
	const [width, height] = [sourceWidth * contain, sourceHeight * contain];
	const moments = resolveMoments({
		clip: { ...params, start: params.timeOffset }, timeAt, filtered: state.effectPasses.length > 0, context,
		box: { left: -width / 2, top: -height / 2, width, height },
		transformAt: (time) => resolveVisualPlacement(params, { ...context, time })?.transform,
		momentAt: (time) => visualStateAt({ params, context: { ...context, time }, sourceWidth, sourceHeight, clock: state.localTime }),
	});
	return moments ? { ...state, moments } : state;
}

/** The time at each share (0 to 1) of the open shutter, for a clip with motion blur; undefined without it. */
function shutterOf({ shutterAngle: angle, start, duration }: { shutterAngle?: number; start: number; duration: number }, { renderer: { fps }, time }: ResolveContext) {
	return angle ? shutterTime({ time, ticksPerFrame: (TICKS_PER_SECOND * fps.denominator) / fps.numerator, angle, start, end: start + duration }) : undefined;
}

/**
 * A clip with motion blur at the moments of this frame it is drawn at; undefined when it stands still in it.
 * Looking whether it moves only takes its transform; the rest is worked out for a moment that is drawn.
 */
function resolveMoments({ clip, timeAt, filtered, context, box, transformAt, momentAt, pose }: {
	clip: { start: number } & Pick<VisualNodeParams, "masks" | "animations" | "effects">;
	timeAt: (share: number) => number;
	/** It has effects at the frame's time, its own or the blur of an animation preset. */
	filtered: boolean;
	context: ResolveContext;
	box: Parameters<typeof travel>[0];
	transformAt: (time: number) => Transform | undefined;
	momentAt: (time: number) => ClipMoment | null;
	/** For a 3D text: its letters, which the 3D code draws at each moment; its masks and effects stay as they are. */
	pose?: { at: (time: number) => Pose; radius: number };
}): ClipMoment[] | undefined {
	const { renderer, quick = false, onReduced } = context;
	const { masks, animations, effects, start } = clip;
	const places = PROBE_SHARES.flatMap((share) => {
		const transform = transformAt(timeAt(share));
		return transform ? [placeOnOutput(transform, renderer)] : [];
	});
	const { shares, reduced } = momentShares({
		travelled: travel(box, places) + (pose ? poseTravel(PROBE_SHARES.map((share) => pose.at(timeAt(share))), pose.radius) : 0), quick,
		reshaped: !pose && masksChange(masks, animations, timeAt(0) - start, timeAt(1) - start),
		cost: pose ? "space" : hasChangingMasks(masks, animations) ? "masked" : filtered || drawnMasks(masks).length > 0 || effects?.some(({ enabled }) => enabled) ? "layered" : "placed",
	});
	if (shares.length === 0) return undefined;
	if (reduced) onReduced?.();
	return shares.flatMap((share) => momentAt(timeAt(share)) ?? []);
}

/** A clip's place, opacity and effects at the time of `context`. */
function visualStateAt({
	params,
	context,
	sourceWidth,
	sourceHeight,
	placement = resolveVisualPlacement(params, context),
	clock,
}: VisualStateOptions & { clock?: number }): ResolvedVisualNodeState | null {
	if (!placement) return null;
	const { localTime, preset } = placement;
	const opacity =
		resolveOpacityAtTime({
			baseOpacity: params.opacity,
			animations: params.animations,
			localTime,
		}) * preset.opacity;
	const containScale = Math.min(
		context.renderer.width / sourceWidth,
		context.renderer.height / sourceHeight,
	);
	const { transform, place3d } = inSpace(placement.transform, placement.place, () => ({
		width: sourceWidth * containScale, height: sourceHeight * containScale, canvas: context.renderer,
	}));
	const effectWidth = Math.round(
		Math.abs(sourceWidth * containScale * transform.scaleX),
	);
	const effectHeight = Math.round(
		Math.abs(sourceHeight * containScale * transform.scaleY),
	);

	const passWidth = Math.max(1, Math.round(effectWidth * context.renderer.renderScale));
	const passHeight = Math.max(1, Math.round(effectHeight * context.renderer.renderScale));
	return {
		localTime,
		transform,
		opacity,
		...(place3d && { place3d }),
		effectPasses: withPresetBlur(
			resolveEffectPassGroups({
				effects: params.effects,
				animations: params.animations,
				localTime,
				clock,
				width: passWidth,
				height: passHeight,
			}),
			preset,
			passWidth,
			passHeight,
		),
	};
}

/**
 * In a 3D scene the clip's picture is drawn flat, in the middle of the canvas and not turned, and its
 * place goes with it; a picture larger than the canvas is drawn to fit, to `grow` back in the scene.
 * In a flat scene (no `place`) the transform is the one given.
 */
function inSpace(
	transform: Transform,
	place: Place3d | undefined,
	/** The picture's size at scale 1, in canvas pixels. */
	size: () => { width: number; height: number; canvas: { width: number; height: number } },
): { transform: Transform; place3d?: ResolvedPlace3d } {
	if (!place) return { transform };
	const { canvas, ...picture } = size();
	const [width, height] = [picture.width * Math.abs(transform.scaleX), picture.height * Math.abs(transform.scaleY)];
	const grow = Math.max(1, width / canvas.width, height / canvas.height);
	return {
		transform: { position: { x: 0, y: 0 }, rotate: 0, scaleX: transform.scaleX / grow, scaleY: transform.scaleY / grow },
		place3d: { ...place, x: transform.position.x, y: transform.position.y, rotate: transform.rotate, grow, width, height },
	};
}

function resolveVisualPlacement(params: VisualNodeParams, context: ResolveContext) {
	const clipTime = context.time - params.timeOffset;
	if (clipTime < 0 || clipTime >= params.duration) return null;

	const localTime = getElementLocalTime({
		timelineTime: context.time,
		elementStartTime: params.timeOffset,
		elementDuration: params.duration,
	});
	const preset = params.presets ? presetLayerAt(params.presets, localTime, params.duration, context.renderer.height) : NO_PRESET_LAYER;
	const { transform: carried, place } = placeAt(params, localTime, context.time);
	const transform = withPresetLayer(
		applyHeld({
			transform: applyShake({
				transform: carried,
				settings: params.shake,
				animations: params.animations,
				localTime,
				ticksPerSecond: TICKS_PER_SECOND,
			}),
			settings: params.held,
			seconds: localTime / TICKS_PER_SECOND,
			canvas: context.renderer,
		}),
		preset,
	);
	return { localTime, preset, transform, place };
}

/** Where a clip is at a moment: its settings and keyframes, carried by what it is attached to. */
function placeAt(
	{ transform, place3d, animations, follow }: Pick<VisualNodeParams, "transform" | "place3d" | "animations" | "follow">,
	localTime: number,
	time: number,
): { transform: Transform; place?: Place3d } {
	return carryTransform({
		transform: resolveTransformAtTime({ baseTransform: transform, animations, localTime }),
		place: place3d && place3dAt(place3d, animations, localTime),
		follow, time,
	});
}

/** The transform with an animation preset's scale, drop and tilt on top. */
function withPresetLayer(transform: Transform, preset: PresetLayer): Transform {
	if (preset === NO_PRESET_LAYER) return transform;
	return {
		...transform,
		position: { ...transform.position, y: transform.position.y + preset.offsetY },
		scaleX: transform.scaleX * preset.scale,
		scaleY: transform.scaleY * preset.scale,
		rotate: transform.rotate + preset.rotate,
	};
}

/** The clip's effect pass groups and an animation preset's blur after them (the same array while it blurs nothing). */
function withPresetBlur(groups: EffectPass[][], preset: PresetLayer, width: number, height: number): EffectPass[][] {
	if (preset.blur <= 0) return groups;
	const passes = buildGaussianBlurPasses({
		sigmaX: intensityToSigma({ intensity: preset.blur, resolution: width, reference: 1920 }),
		sigmaY: intensityToSigma({ intensity: preset.blur, resolution: height, reference: 1080 }),
	});
	return passes.length ? [...groups, passes] : groups;
}

function clearCompoundVideoFrames(node: AnyBaseNode): void {
	if (node instanceof VideoNode || (node instanceof BlurBackgroundNode && node.params.mediaType === "video")) {
		node.resolved = null;
	}
	if (node instanceof CompoundNode && node.resolved) {
		node.resolved = null;
		clearCompoundVideoFrames(node.params.content);
	}
	for (const child of node.children) clearCompoundVideoFrames(child);
}

// The nested scene is resolved at its own local time: t - startTime + trimStart.
async function resolveCompoundNode({
	node,
	context,
}: {
	node: CompoundNode;
	context: ResolveContext;
}): Promise<void> {
	const wasVisible = node.resolved !== null;
	node.resolved = resolveVisualState({
		params: node.params,
		context,
		sourceWidth: context.renderer.width,
		sourceHeight: context.renderer.height,
	});
	if (!node.resolved) {
		if (wasVisible) clearCompoundVideoFrames(node.params.content);
		return;
	}

	await resolveNode({
		node: node.params.content,
		context: {
			...context,
			time: context.time - node.params.timeOffset + node.params.trimStart,
		},
	});
}

async function resolveVideoNode({
	node,
	context,
}: {
	node: VideoNode;
	context: ResolveContext;
}): Promise<VideoNode["resolved"]> {
	const placement = resolveVisualPlacement(node.params, context);
	if (!placement) return null;

	const seconds = videoSourceSeconds(node.params, context.time - node.params.timeOffset);
	const { width, height, outputWidth, outputHeight } = context.renderer;
	const { scaleX, scaleY } = placement.transform;
	const frame = await readVideoFrame(node.params, seconds, context, (source) => {
		const containScale = Math.min(width / source.width, height / source.height);
		return containScale * Math.max(
			(Math.abs(scaleX) * outputWidth) / width,
			(Math.abs(scaleY) * outputHeight) / height,
		);
	});
	if (!frame) {
		return null;
	}

	const visualState = resolveVisualState({
		params: node.params,
		context,
		sourceWidth: frame.sourceWidth,
		sourceHeight: frame.sourceHeight,
		placement,
	});
	if (!visualState) {
		return null;
	}

	return {
		...visualState,
		source: frame.canvas,
		sourceWidth: frame.sourceWidth,
		sourceHeight: frame.sourceHeight,
		sourceVersion: frame.timestamp,
	};
}

function readVideoFrame(
	{ mediaId, file }: { mediaId: string; file: MediaFile },
	seconds: number,
	context: ResolveContext,
	getScale: (source: { width: number; height: number }) => number,
) {
	const readOriginal = () => context.renderer.videoCache.getFrameAt({
		file,
		time: seconds,
		getScale: context.renderer.exactFrames ? undefined : getScale,
		maxTextureDimension: getRendererLimits().maxTextureDimension,
		throwOnSeekError: context.renderer.strictVideoDecoding,
		signal: context.signal,
	});
	const candidate = context.proxies?.get(mediaId);
	if (!candidate || candidate.file !== file) return readMediaSource(mediaId, context, readOriginal);
	return readMediaSource(mediaId, context, async () => {
		const info = candidate.info;
		const mapped = proxyTime(info, seconds);
		if (mapped !== undefined) {
			const frame = await context.renderer.videoCache.getProxyFrameAt(
				new URL("/api/proxies?key=" + info.key, location.origin).href, mapped,
				getRendererLimits().maxTextureDimension, context.signal,
			);
			if (frame) return { ...frame, sourceWidth: info.width, sourceHeight: info.height };
			context.onProxyUnavailable?.(info.key);
		}
		return readOriginal();
	});
}

async function readMediaSource<T>(
	mediaId: string,
	{ renderer, signal }: ResolveContext,
	read: () => Promise<T>,
): Promise<T | null> {
	if (renderer.failedMediaIds.has(mediaId)) return null;
	signal?.throwIfAborted();
	try {
		return await waitWithAbort(read(), signal);
	} catch (error) {
		signal?.throwIfAborted();
		if (!renderer.onMediaFailure) throw error;
		if (renderer.failedMediaIds.has(mediaId)) return null;
		renderer.failedMediaIds.add(mediaId);
		renderer.onMediaFailure(mediaId, error);
		return null;
	}
}

/** What a clip of a model shows `localTime` into it. */
export const modelPoseAt = ({ params: { params, animations, trimStart } }: Model3dNode, localTime: number) => ({
	params: modelParamsAt({ params, animations, localTime }),
	// The file's animation goes on through a split, as a video's frames do.
	time: modelSourceSeconds(localTime, trimStart),
});

async function resolveModel3dNode({ node, context }: { node: Model3dNode; context: ResolveContext }): Promise<ResolvedVisualSourceNodeState | null> {
	const { width, height, pixelScale } = modelRenderSize(node.params.params.modelPlacement, context.renderer);
	const visualState = resolveVisualState({ params: node.params, context, sourceWidth: width, sourceHeight: height });
	if (!visualState) return null;
	const poseAt = (localTime: number) => modelPoseAt(node, localTime);
	// three.js is loaded with the first model a timeline draws.
	const { renderModel3d } = await waitWithAbort(loadModelTools(), context.signal);
	const moments = await modelMoments({ node, context, scale: visualState.transform, poseAt });
	const source = await waitWithAbort(
		renderModel3d({
			id: node.params.mediaId, file: node.params.file, ...poseAt(visualState.localTime), moments, width, height, pixelScale, signal: context.signal,
		}),
		context.signal,
	);
	return { ...visualState, source, sourceWidth: width, sourceHeight: height };
}

/**
 * A model with motion blur that turns or plays its animation, at the moments of this frame it is drawn at. Its
 * place, size and opacity are the compositor's to blur, as for a photo.
 */
async function modelMoments<T extends { params: ParamValues; time: number }>({ node: { params: { mediaId, file, timeOffset: start, duration, shutterAngle, params } }, context, scale, poseAt }: {
	node: Model3dNode; context: ResolveContext; scale: Pick<Transform, "scaleX" | "scaleY">; poseAt: (localTime: number) => T;
}): Promise<T[] | undefined> {
	const timeAt = shutterOf({ shutterAngle, start, duration }, context);
	if (!timeAt) return undefined;
	const { animationMoment, preparedModel } = await waitWithAbort(loadModelTools(), context.signal);
	const model = await waitWithAbort(preparedModel(mediaId, file), context.signal);
	const at = (share: number) => poseAt(getElementLocalTime({ timelineTime: timeAt(share), elementStartTime: start, elementDuration: duration }));
	const { width, height, outputWidth } = context.renderer;
	const side = params.modelPlacement === "file" ? Math.max(width, height) : Math.min(width, height);
	const radius = (side / 2) * Math.max(Math.abs(scale.scaleX), Math.abs(scale.scaleY)) * (outputWidth / width);
	const poses = PROBE_SHARES.map((share): Pose => {
		const { params, time } = at(share);
		const state = model3dState(params);
		return { state, clock: animationMoment(model, state, time) };
	});
	const { shares, reduced } = momentShares({ travelled: poseTravel(poses, radius), cost: "space", quick: context.quick ?? false, reshaped: false });
	if (reduced) context.onReduced?.();
	return shares.length > 0 ? shares.map(at) : undefined;
}

/** A 3D model in a 3D scene: what it shows now. The scene is drawn whole (compositor/space3d.ts). */
async function resolveSpaceModelNode({ node, context }: { node: SpaceModelNode; context: ResolveContext }): Promise<ResolvedSpaceModelState | null> {
	// Its effects and masks work on the whole picture: a source the size of the canvas.
	const visualState = resolveVisualState({ params: node.params, context, sourceWidth: context.renderer.width, sourceHeight: context.renderer.height });
	if (!visualState) return null;
	const { mediaId, file, params, animations, trimStart } = node.params;
	const poseAt = (localTime: number) => ({ state: model3dState(modelParamsAt({ params, animations, localTime })), seconds: modelSourceSeconds(localTime, trimStart) });
	const { animationMoment, preparedModel } = await waitWithAbort(loadModelTools(), context.signal);
	const model = await waitWithAbort(preparedModel(mediaId, file), context.signal);
	const { atShare } = visualState;
	return {
		...visualState, model, ...poseAt(visualState.localTime),
		...(atShare && {
			atShare: (share: number) => {
				const moment = atShare(share);
				if (!moment) return null;
				const { state, seconds } = poseAt(moment.localTime);
				return { ...moment, pose: { state, seconds, clock: animationMoment(model, state, seconds) } };
			},
		}),
	};
}

/**
 * A Lottie clip's frame for this time. The animation starts with the clip (a split's later part goes
 * on where the first stopped) and plays again from its start when the clip is longer. It is drawn at the
 * size it is shown, larger where the clip is scaled up, so its shapes stay sharp.
 */
async function resolveLottieNode({ node, context }: { node: LottieNode; context: ResolveContext }): Promise<ResolvedVisualSourceNodeState | null> {
	const placement = resolveVisualPlacement(node.params, context);
	if (!placement) return null;
	const deviceLimit = getRendererLimits().maxTextureDimension;
	const { width, height } = lottieRenderSize({
		width: node.params.width, height: node.params.height,
		canvasWidth: context.renderer.width, canvasHeight: context.renderer.height,
		renderScale: context.renderer.renderScale,
		scale: Math.max(Math.abs(placement.transform.scaleX), Math.abs(placement.transform.scaleY)),
		maxSize: Math.min(LOTTIE_MAX_RENDER_SIZE, deviceLimit ?? LOTTIE_MAX_RENDER_SIZE),
	});
	const visualState = resolveVisualState({ params: node.params, context, sourceWidth: width, sourceHeight: height, placement });
	if (!visualState) return null;
	const { mediaId, file, trimStart } = node.params;
	const seconds = (visualState.localTime + trimStart) / TICKS_PER_SECOND;
	// The player code is loaded first, as for 3D models: a chunk that fails to load is not the file's fault.
	const { renderLottieFrame } = await waitWithAbort(loadLottieTools(), context.signal);
	const source = await readMediaSource(mediaId, context, () =>
		renderLottieFrame({ id: mediaId, file, width, height, seconds, signal: context.signal }));
	if (!source) return null;
	return { ...visualState, source, sourceWidth: width, sourceHeight: height };
}

async function resolveImageNode({
	node,
	context,
}: {
	node: ImageNode;
	context: ResolveContext;
}): Promise<ImageNode["resolved"]> {
	const { mediaId, url, maxSourceSize, box, timeOffset, duration } = node.params;
	if (context.time < timeOffset || context.time >= timeOffset + duration) return null;

	const deviceLimit = getRendererLimits().maxTextureDimension;
	const source = await readMediaSource(mediaId, context, () => loadImageSource({
		url,
		box,
		maxSourceSize: deviceLimit === undefined ? maxSourceSize : Math.min(maxSourceSize ?? Infinity, deviceLimit),
	}));
	if (!source) return null;
	const visualState = resolveVisualState({
		params: node.params,
		context,
		sourceWidth: source.naturalWidth,
		sourceHeight: source.naturalHeight,
	});
	if (!visualState) {
		return null;
	}

	return {
		...visualState,
		source: source.source,
		sourceWidth: source.naturalWidth,
		sourceHeight: source.naturalHeight,
	};
}

async function resolveStickerNode({
	node,
	context,
}: {
	node: StickerNode;
	context: ResolveContext;
}): Promise<ResolvedVisualSourceNodeState | null> {
	const source = await waitWithAbort(loadStickerSource({ stickerId: node.params.stickerId }), context.signal);
	const sourceWidth = node.params.intrinsicWidth ?? source.width;
	const sourceHeight = node.params.intrinsicHeight ?? source.height;
	const visualState = resolveVisualState({
		params: node.params,
		context,
		sourceWidth,
		sourceHeight,
	});
	if (!visualState) {
		return null;
	}

	return {
		...visualState,
		source: source.source,
		sourceWidth,
		sourceHeight,
	};
}

function resolveGraphicNode({
	node,
	context,
}: {
	node: GraphicNode;
	context: ResolveContext;
}): ResolvedGraphicNodeState | null {
	const visualState = resolveVisualState({
		params: node.params,
		context,
		sourceWidth: DEFAULT_GRAPHIC_SOURCE_SIZE,
		sourceHeight: DEFAULT_GRAPHIC_SOURCE_SIZE,
	});
	if (!visualState) {
		return null;
	}

	const paramsAt = (localTime: number) => resolveGraphicElementParamsAtTime({ element: node.params, localTime });
	const { atShare } = visualState;
	return {
		...visualState,
		resolvedParams: paramsAt(visualState.localTime),
		...(atShare && {
			atShare: (share: number) => {
				const moment = atShare(share);
				return moment && { ...moment, params: paramsAt(moment.localTime) };
			},
		}),
		duration: node.params.duration,
	};
}

/** Where a text is, with its shake and its in or out animation. */
function placeTextAt(params: TextNode["params"], localTime: number, time: number, preset: PresetLayer, canvas: { width: number; height: number }): ReturnType<typeof placeAt> {
	const { transform, place } = placeAt(params, localTime, time);
	const shaken = applyShake({ transform, settings: readShakeSettings(params.params), animations: params.animations, localTime, ticksPerSecond: TICKS_PER_SECOND });
	return { transform: withPresetLayer(applyHeld({ transform: shaken, settings: readHeld(params.params), seconds: localTime / TICKS_PER_SECOND, canvas }), preset), place };
}

function resolveTextNode({
	node,
	context,
}: {
	node: TextNode;
	context: ResolveContext;
}): ResolvedTextNodeState | null {
	if (
		context.time < node.params.startTime ||
		context.time >= node.params.startTime + node.params.duration
	) {
		return null;
	}

	const localTime = getElementLocalTime({
		timelineTime: context.time,
		elementStartTime: node.params.startTime,
		elementDuration: node.params.duration,
	});
	const background = buildTextBackgroundFromElement({ element: node.params });
	const preset = presetLayerAt(readPresetSettings(node.params.params), localTime, node.params.duration, context.renderer.height);
	const measuredText = measureTextElement({
		element: node.params,
		canvasHeight: node.params.canvasHeight,
		localTime,
		ctx: getTextMeasurementContext(),
		presetTyped: preset.typed,
		presetLetters: preset.letters,
	});
	const { transform: placed, place } = placeTextAt(node.params, localTime, context.time, preset, context.renderer);
	// The text is drawn about its anchor, in the middle of the canvas: both sides of it must fit.
	const size = () => {
		const { left, top, width, height } = measuredText.visualRect;
		return {
			width: 2 * Math.max(Math.abs(left), Math.abs(left + width)),
			height: 2 * Math.max(Math.abs(top), Math.abs(top + height)),
			canvas: context.renderer,
		};
	};
	const { transform, place3d } = inSpace(placed, place, size);

	const textColor = resolveColorAtTime({
		baseColor:
			typeof node.params.params.color === "string"
				? node.params.params.color
				: "#ffffff",
		animations: node.params.animations,
		propertyPath: "color",
		localTime,
	});

	const opacityAt = (localTime: number, preset: PresetLayer) => resolveOpacityAtTime({ baseOpacity: node.params.opacity, animations: node.params.animations, localTime }) * preset.opacity;
	const passesAt = (at: number, preset: PresetLayer) => {
		const { outputWidth: width, outputHeight: height } = context.renderer;
		return withPresetBlur(resolveEffectPassGroups({ effects: node.params.effects, animations: node.params.animations, localTime: at, clock: localTime, width, height }), preset, width, height);
	};
	const effectPasses = passesAt(localTime, preset);
	const presets = readPresetSettings(node.params.params);
	const { params: settings, animations, canvasHeight, startTime: start, duration } = node.params;
	const solidAt = (localTime: number) => text3dState({
		params: settings, animations, localTime, layout: measuredText, color: textColor, canvasHeight, ctx: getTextMeasurementContext(),
	});
	const solid = is3dText(node.params) ? solidAt(localTime) : undefined;
	const poseAt = (at: number) => (animations && Object.keys(animations).length > 0 ? solidAt(at) : solid);
	// The letters stay as they are at the frame's own time: only what the clip as a whole does is blurred.
	const stateAt = (time: number) => {
		const at = getElementLocalTime({ timelineTime: time, elementStartTime: start, elementDuration: duration });
		const then = presetLayerAt(presets, at, duration, context.renderer.height);
		const { transform, place } = placeTextAt(node.params, at, time, then, context.renderer);
		return { at, then, ...inSpace(transform, place, size) };
	};
	const timeAt = shutterOf({ shutterAngle: node.params.shutterAngle, start, duration }, context);
	const moments = timeAt && !place
		? resolveMoments({
			clip: { ...node.params, start }, timeAt, filtered: effectPasses.length > 0, context, box: measuredText.visualRect,
			transformAt: (time) => stateAt(time).transform,
			momentAt: (time) => {
				const { at, then, transform } = stateAt(time);
				return { localTime: at, transform, opacity: opacityAt(at, then), effectPasses: passesAt(at, then), ...(solid && { solid: poseAt(at) }) };
			},
			...(solid && {
				pose: {
					at: (time) => ({ state: poseAt(stateAt(time).at) ?? solid, clock: 0 }),
					radius: (Math.max(size().width * Math.abs(transform.scaleX), size().height * Math.abs(transform.scaleY)) / 2) * (context.renderer.outputWidth / context.renderer.width),
				},
			}),
		})
		: undefined;
	const atShare = timeAt && place
		? (share: number): SpaceMoment => {
			const { at, then, transform, place3d } = stateAt(timeAt(share));
			const state = solid && poseAt(at);
			return { localTime: at, transform, opacity: opacityAt(at, then), place3d, ...(state && { pose: { state, seconds: 0, clock: 0 } }) };
		}
		: undefined;

	return {
		localTime,
		transform,
		...(moments && { moments }),
		...(place3d && { place3d }),
		...(atShare && { atShare }),
		...(solid && { solid }),
		opacity: opacityAt(localTime, preset),
		textColor,
		backgroundColor: resolveColorAtTime({
			baseColor: background.color,
			animations: node.params.animations,
			propertyPath: "background.color",
			localTime,
		}),
		effectPasses,
		measuredText,
	};
}

async function resolveBlurBackgroundNode({
	node,
	context,
}: {
	node: BlurBackgroundNode;
	context: ResolveContext;
}): Promise<ResolvedBlurBackgroundNodeState | null> {
	const clipTime = context.time - node.params.timeOffset;
	if (clipTime < 0 || clipTime >= node.params.duration) {
		return null;
	}

	const backdropSource = await resolveBackdropSource({ node, clipTime, context });
	if (!backdropSource) {
		return null;
	}

	return {
		backdropSource,
		passes: buildGaussianBlurPasses({
			sigmaX: intensityToSigma({
				intensity: node.params.blurIntensity,
				resolution: context.renderer.outputWidth,
				reference: 1920,
			}),
			sigmaY: intensityToSigma({
				intensity: node.params.blurIntensity,
				resolution: context.renderer.outputHeight,
				reference: 1080,
			}),
		}),
	};
}

async function resolveBackdropSource({
	node,
	clipTime,
	context,
}: {
	node: BlurBackgroundNode;
	clipTime: number;
	context: ResolveContext;
}): Promise<BackdropSource | null> {
	if (node.params.mediaType === "video") {
		const seconds = videoSourceSeconds(node.params, clipTime);
		const { outputWidth, outputHeight } = context.renderer;
		const frame = await readVideoFrame(node.params, seconds, context, ({ width, height }) =>
			Math.max(outputWidth / width, outputHeight / height),
		);
		if (!frame) {
			return null;
		}

		return {
			source: frame.canvas,
			width: frame.sourceWidth,
			height: frame.sourceHeight,
			version: frame.timestamp,
		};
	}

	const { mediaId, url } = node.params;
	const source = await readMediaSource(mediaId, context, () => loadImageSource({
		url, maxSourceSize: getRendererLimits().maxTextureDimension,
	}));
	if (!source) return null;
	return {
		source: source.source,
		width: source.naturalWidth,
		height: source.naturalHeight,
	};
}

function resolveEffectLayerNode({
	node,
	context,
}: {
	node: EffectLayerNode;
	context: ResolveContext;
}): ResolvedEffectLayerNodeState | null {
	const clipTime = context.time - node.params.timeOffset;
	if (clipTime < 0 || clipTime >= node.params.duration) {
		return null;
	}

	const definition = effectsRegistry.get(node.params.effectType);
	const passes = resolveEffectPasses({
		definition,
		effectParams: resolveGraphicParamsAtTime({
			params: node.params.effectParams,
			definitions: definition.params,
			animations: node.params.animations,
			localTime: clipTime,
		}),
		width: context.renderer.outputWidth,
		height: context.renderer.outputHeight,
		time: clipTime / TICKS_PER_SECOND,
		lut: node.params.lut?.cube,
	});
	if (passes.length === 0) {
		return null;
	}

	return {
		passes,
	};
}
