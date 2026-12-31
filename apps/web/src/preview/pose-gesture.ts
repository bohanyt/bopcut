// The preview's pose gesture: in pose mode, a press on the posed model clip picks the part under the
// pointer, and a drag turns that part about its pivot. A plain drag turns it in the screen's plane like a
// clock hand around the pivot; with Shift it turns like a trackball (a drag across the clip's height, or in
// a 3D scene the picture's, is half a turn). The part's rotation channels change by parameter, or by keyframe at the playhead when
// that channel already has keyframes, as the other preview drags do.
import { atRest, getElementLocalTime, hasKeyframesForPath, keyTime, upsertPathKeyframe } from "@/animation";
import type { MediaAsset } from "@/media/types";
import { isModelFile } from "@/media/media-utils";
import { NUMBER_CHANNEL_LAYOUT, type ParamValues } from "@/params";
import { modelSourceSeconds } from "@/model3d/animation-time";
import { modelParamsAt } from "@/model3d/params-at-time";
import { partParamKey } from "@/model3d/parts";
import type { Ndc, Stand } from "@/model3d/pose";
import type { PreparedModel } from "@/model3d/render";
import { loadedModelTools } from "@/model3d/graphics";
import { model3dState, type Model3dState } from "@/model3d/state";
import type { ImageElement, TimelineElement } from "@/timeline";
import type { SceneObject } from "@/space3d/scene-objects";
import type { Sight } from "@/space3d/sight";
import { mediaTime, type MediaTime } from "@/wasm";
import type { ElementBounds } from "./element-bounds";

type Point = { readonly x: number; readonly y: number };
const CHANNELS = ["rotationX", "rotationY", "rotationZ"] as const;

export interface PoseSession {
	readonly trackId: string;
	readonly elementId: string;
	readonly part: string;
	/** The part under the pointer, which a click without a drag picks. */
	readonly under?: string | null;
	readonly origin: Point;
	/** The part's pivot on the canvas. */
	readonly pivot: Point;
	/** Where the clip's picture is; in a 3D scene that is all of the scene's. */
	readonly bounds: ElementBounds;
	/** Where the clip stands, in a 3D scene. */
	readonly stand?: Stand;
	readonly model: PreparedModel;
	readonly state: Model3dState;
	readonly seconds: number;
	readonly localTime: MediaTime;
	readonly isWithinRange: boolean;
	readonly animations: ImageElement["animations"];
	/** The part's rotation channels when the drag began. */
	readonly baseline: Record<string, number>;
}

/** The box around some points, as far as it is in the frame. */
export function boxOf(points: readonly Point[], frame: { width: number; height: number }) {
	const within = (value: number, size: number) => Math.min(size, Math.max(0, value));
	const [xs, ys] = [points.map(({ x }) => within(x, frame.width)), points.map(({ y }) => within(y, frame.height))];
	return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
}

/**
 * Whether a press on a posed model is meant for a clip in front of it (a caption, a sticker). Not for one that
 * covers all of the model, such as a see-through picture over the whole frame: the model could never be pressed.
 */
export const takesPress = (front: ReturnType<typeof boxOf>, model: ReturnType<typeof boxOf>): boolean =>
	front.left > model.left + 1 || front.right < model.right - 1 || front.top > model.top + 1 || front.bottom < model.bottom - 1;

/** A canvas point as a point of the clip's picture (-1..1 across and up). */
export function canvasToNdc(point: Point, bounds: ElementBounds): Ndc {
	const angle = (-bounds.rotation * Math.PI) / 180;
	const dx = point.x - bounds.cx;
	const dy = point.y - bounds.cy;
	const x = dx * Math.cos(angle) - dy * Math.sin(angle);
	const y = dx * Math.sin(angle) + dy * Math.cos(angle);
	return { x: (2 * x) / bounds.width, y: (-2 * y) / bounds.height };
}

/** A point of the clip's picture as a canvas point. */
export function ndcToCanvas(ndc: Ndc, bounds: ElementBounds): Point {
	const angle = (bounds.rotation * Math.PI) / 180;
	const x = (ndc.x * bounds.width) / 2;
	const y = (-ndc.y * bounds.height) / 2;
	return { x: bounds.cx + x * Math.cos(angle) - y * Math.sin(angle), y: bounds.cy + x * Math.sin(angle) + y * Math.cos(angle) };
}

/**
 * A pose drag pressed at `point` on the posed clip: the part under it (or `fallbackPart` when the press
 * misses every part, and wherever it is when that one is chosen), or null when nothing can be posed (not a
 * loaded model, no part).
 */
export function startPoseSession({ trackId, element, bounds, stand, point, timelineTime, mediaAsset, canvasSize, fallbackPart, isChosen }: {
	trackId: string; element: TimelineElement; bounds: ElementBounds; point: Point; timelineTime: number;
	stand?: Stand; mediaAsset: MediaAsset | undefined; canvasSize: { width: number; height: number }; fallbackPart: string | null; isChosen?: boolean;
}): PoseSession | null {
	if (element.type !== "image" || !mediaAsset?.file || !isModelFile(mediaAsset.file)) return null;
	// A model can only be loaded once the model code is: until then there is nothing to pose.
	const tools = loadedModelTools();
	const model = tools?.cachedModel(mediaAsset.id, mediaAsset.file);
	if (!tools || !model) return null;
	const { pickPart, partPivot } = tools;
	const localTime = mediaTime({ ticks: getElementLocalTime({ timelineTime, elementStartTime: element.startTime, elementDuration: element.duration }) });
	const params = modelParamsAt({ params: element.params, animations: atRest(element.animations), localTime });
	const state = model3dState(params);
	const seconds = modelSourceSeconds(localTime, element.trimStart);
	const aspect = state.placement === "file" ? canvasSize.width / canvasSize.height : 1;
	const under = pickPart({ model, state, time: seconds, ndc: canvasToNdc(point, bounds), aspect, stand });
	// Turning a hidden part would show nothing.
	const canTurn = isChosen && fallbackPart && model.parts.has(fallbackPart) && params[partParamKey(fallbackPart, "visible")] !== false;
	const part = (canTurn ? fallbackPart : under) ?? fallbackPart;
	if (!part) return null;
	const pivot = partPivot({ model, state, time: seconds, part, aspect, stand });
	if (!pivot) return null;
	const baseline = Object.fromEntries(CHANNELS.map((channel) => {
		const value = params[partParamKey(part, channel)];
		return [partParamKey(part, channel), typeof value === "number" ? value : 0];
	}));
	return {
		trackId, elementId: element.id, part, under, origin: point, pivot: ndcToCanvas(pivot, bounds), bounds, stand, model, state, seconds, localTime,
		isWithinRange: timelineTime >= element.startTime && timelineTime <= element.startTime + element.duration,
		animations: element.animations, baseline,
	};
}

/** A pose drag on a model that stands in an open 3D scene; `at` is a point of the scene's picture. */
export function startScenePose({ object: { trackId, element, kind, at: [x, y], place, scale }, sight: { canvas, camera }, at, ...rest }: {
	object: SceneObject; sight: Sight; at: Point; timelineTime: number; mediaAsset: MediaAsset | undefined; fallbackPart: string | null; isChosen?: boolean;
}): PoseSession | null {
	if (kind !== "model") return null;
	return startPoseSession({
		...rest, trackId, element, point: at, canvasSize: canvas, stand: { place: { ...place, x, y }, scale, canvas, camera },
		bounds: { cx: canvas.width / 2, cy: canvas.height / 2, width: canvas.width, height: canvas.height, rotation: 0 },
	});
}

/** The element patch for the drag at `current`: the part's rotation channels, as params or keyframes. */
export function poseGesturePatch(session: PoseSession, current: Point, { trackball }: { trackball: boolean }): Partial<TimelineElement> {
	const { bounds, pivot, origin } = session;
	// A session holds a loaded model, so the model code is loaded.
	const tools = loadedModelTools();
	if (!tools) return {};
	const { screenTurn, trackballTurn, turnedPartRotation } = tools;
	// A mirrored clip turns the other way on screen.
	const mirrored = Math.sign(bounds.width * bounds.height) < 0;
	let turn;
	if (trackball) {
		const angle = (-bounds.rotation * Math.PI) / 180;
		const dx = current.x - origin.x;
		const dy = current.y - origin.y;
		const localX = dx * Math.cos(angle) - dy * Math.sin(angle);
		const localY = dx * Math.sin(angle) + dy * Math.cos(angle);
		turn = trackballTurn(localX * Math.sign(bounds.width), localY * Math.sign(bounds.height), Math.PI / Math.abs(bounds.height));
	} else {
		const from = Math.atan2(origin.y - pivot.y, origin.x - pivot.x);
		const to = Math.atan2(current.y - pivot.y, current.x - pivot.x);
		// Canvas y points down: a clockwise sweep on the canvas is a negative turn about the camera axis.
		turn = screenTurn((mirrored ? 1 : -1) * (to - from));
	}
	const rotation = turnedPartRotation({ model: session.model, state: session.state, time: session.seconds, part: session.part, turn, stand: session.stand });
	if (!rotation) return {};
	const params: ParamValues = {};
	let animations = session.animations;
	CHANNELS.forEach((channel, index) => {
		const key = partParamKey(session.part, channel);
		const value = rotation[index];
		if (Math.abs(value - session.baseline[key]) < 1e-6) return;
		if (session.isWithinRange && hasKeyframesForPath({ animations, propertyPath: key })) {
			animations = upsertPathKeyframe({ animations, propertyPath: key, time: keyTime({ animations, propertyPath: key, time: session.localTime }), value, channelLayout: NUMBER_CHANNEL_LAYOUT, coerceValue: ({ value }) => value });
		} else {
			params[key] = value;
		}
	});
	return { params, ...(animations !== session.animations && { animations }) };
}
