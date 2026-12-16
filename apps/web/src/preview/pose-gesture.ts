// The preview's pose gesture: in pose mode, a press on the posed model clip picks the part under the
// pointer, and a drag turns that part about its pivot. A plain drag turns it in the screen's plane like a
// clock hand around the pivot; with Shift it turns like a trackball (a drag across the clip's height is
// half a turn). The part's rotation channels change by parameter, or by keyframe at the playhead when
// that channel already has keyframes, as the other preview drags do.
import { atRest, getElementLocalTime, hasKeyframesForPath, keyTime, upsertPathKeyframe } from "@/animation";
import type { MediaAsset } from "@/media/types";
import { isModelFile } from "@/media/media-utils";
import { NUMBER_CHANNEL_LAYOUT, type ParamValues } from "@/params";
import { modelSourceSeconds } from "@/model3d/animation-time";
import { modelParamsAt } from "@/model3d/params-at-time";
import { partParamKey } from "@/model3d/parts";
import type { Ndc } from "@/model3d/pose";
import type { PreparedModel } from "@/model3d/render";
import { loadedModelTools } from "@/model3d/graphics";
import { model3dState, type Model3dState } from "@/model3d/state";
import type { ImageElement, TimelineElement } from "@/timeline";
import { mediaTime, type MediaTime } from "@/wasm";
import type { ElementBounds } from "./element-bounds";

type Point = { readonly x: number; readonly y: number };
const CHANNELS = ["rotationX", "rotationY", "rotationZ"] as const;

export interface PoseSession {
	readonly trackId: string;
	readonly elementId: string;
	readonly part: string;
	readonly origin: Point;
	/** The part's pivot on the canvas. */
	readonly pivot: Point;
	readonly bounds: ElementBounds;
	readonly model: PreparedModel;
	readonly state: Model3dState;
	readonly seconds: number;
	readonly localTime: MediaTime;
	readonly isWithinRange: boolean;
	readonly animations: ImageElement["animations"];
	/** The part's rotation channels when the drag began. */
	readonly baseline: Record<string, number>;
}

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
 * misses every part), or null when nothing can be posed (not a loaded model, no part).
 */
export function startPoseSession({ trackId, element, bounds, point, timelineTime, mediaAsset, canvasSize, fallbackPart }: {
	trackId: string; element: TimelineElement; bounds: ElementBounds; point: Point; timelineTime: number;
	mediaAsset: MediaAsset | undefined; canvasSize: { width: number; height: number }; fallbackPart: string | null;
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
	const part = pickPart({ model, state, time: seconds, ndc: canvasToNdc(point, bounds), aspect }) ?? fallbackPart;
	if (!part) return null;
	const pivot = partPivot({ model, state, time: seconds, part, aspect });
	if (!pivot) return null;
	const baseline = Object.fromEntries(CHANNELS.map((channel) => {
		const value = params[partParamKey(part, channel)];
		return [partParamKey(part, channel), typeof value === "number" ? value : 0];
	}));
	return {
		trackId, elementId: element.id, part, origin: point, pivot: ndcToCanvas(pivot, bounds), bounds, model, state, seconds, localTime,
		isWithinRange: timelineTime >= element.startTime && timelineTime <= element.startTime + element.duration,
		animations: element.animations, baseline,
	};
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
	const rotation = turnedPartRotation({ model: session.model, state: session.state, time: session.seconds, part: session.part, turn });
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
