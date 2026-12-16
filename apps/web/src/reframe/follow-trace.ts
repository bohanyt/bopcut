// Face follow without the editor: from a point on the face in a clip's picture, the zoom and position
// keyframes that keep it at the centre of the clip's canvas-locked window, or, for a clip without one (a
// talking head on a vertical frame), at the centre of the frame the clip fills. The editor's click (apply-
// face-follow) and the agent's `face-follow` draft op both use it; the frames are read by the caller's reader.
import { upsertAgentKeyframe } from "@/agent/compound-content";
import { maskAt } from "@/masks/at-time";
import { isCanvasLocked } from "@/masks/canvas-lock";
import { drawnMasks } from "@/masks/modes";
import { clipSpeed } from "@/retime/curve";
import type { VideoElement } from "@/timeline/types";
import { TICKS_PER_SECOND } from "@/wasm";
import { FOLLOW_ZOOM, planFaceFollow, sourceInWindow, type CanvasWindow, type FollowSample } from "./face-follow";
import { patchDetail, trackPoint, type GrayFrame } from "./point-track";
import { framePart, type SourceRect } from "./split-layout";

/** Samples a second: enough to follow a face, few enough to read a long clip quickly. */
const FOLLOW_FPS = 10;
const TRANSFORM_KEYS = ["transform.positionX", "transform.positionY", "transform.scaleX", "transform.scaleY", "transform.rotate"];
/** Less grey-value spread than this around the point is too flat to follow. */
const MIN_DETAIL = 3;

export type FollowFailure = "not-video" | "no-media" | "outside" | "no-detail" | "gone";
export type FrameRequest = { crop: SourceRect; times: number[]; signal?: AbortSignal; onProgress?: (done: number, total: number) => void };
/** Small grey frames of the clip's media: the `crop` part at each source time (seconds). */
export type FrameReader = (request: FrameRequest) => Promise<GrayFrame[]>;
/**
 * The clip's zoom and its position keys (clip seconds, pixels from the canvas centre). `inWindow`: it
 * moves behind a canvas-locked window; otherwise it fills the whole frame.
 */
export type FollowPlan = { scale: number; zoom: number; keys: { time: number; positionX: number; positionY: number }[]; lostShare: number; inWindow: boolean };

/**
 * Whether a clip can follow a face: any video. Behind a canvas-locked window (a split layout's facecam)
 * the window stays and the picture moves inside it; any other clip fills the frame and moves in it.
 */
export function canFollowFace(element: { type: string } | undefined): element is VideoElement {
	return element?.type === "video";
}

/** The canvas-locked window the clip is seen through, among its masks. A face follow keeps it still. */
function windowOf(element: VideoElement) {
	return drawnMasks(element.masks).find(({ mask, mode }) => mode !== "subtract" && isCanvasLocked(mask))?.mask;
}

/** Whether the clip is seen through a canvas-locked window. */
export const behindWindow = (element: VideoElement): boolean => !!windowOf(element);

/**
 * The clip's window on the canvas (as it is at `localTime` of the clip, when it has keyframes), the picture as
 * it is fitted, and the part of the source the window may show. A clip without a canvas-locked window has the whole frame as its window and may show all its picture.
 */
export function followFrame({ element, media, canvas, localTime }: { element: VideoElement; media: { width: number; height: number }; canvas: { width: number; height: number }; localTime: number }) {
	const fit = Math.min(canvas.width / media.width, canvas.height / media.height);
	const shown = { width: media.width * fit, height: media.height * fit };
	const locked = windowOf(element);
	if (!locked) {
		const window: CanvasWindow = { cx: canvas.width / 2, cy: canvas.height / 2, width: canvas.width, height: canvas.height };
		return { window, shown, allowed: { x: 0, y: 0, width: 1, height: 1 } };
	}
	const mask = maskAt(locked, element.animations, localTime).params as { centerX: number; centerY: number; width: number; height: number };
	const window: CanvasWindow = {
		cx: canvas.width / 2 + mask.centerX * canvas.width, cy: canvas.height / 2 + mask.centerY * canvas.height,
		width: mask.width * canvas.width, height: mask.height * canvas.height,
	};
	const param = (key: string, fallback: number) => (typeof element.params[key] === "number" ? (element.params[key] as number) : fallback);
	const allowed = element.reframe?.facecam ?? sourceInWindow({
		frame: { shown, scale: param("transform.scaleX", 1), positionX: param("transform.positionX", 0), positionY: param("transform.positionY", 0) },
		window, canvas,
	});
	return { window, shown, allowed };
}

/**
 * Follows the point `seed` (fractions of the source picture, from its top left) from `seedLocal` seconds
 * into the clip through the whole clip, and plans the zoom and position keys. A failure when the point is
 * outside the part the window may show or too flat to follow. A clip without a window first fills the frame
 * (cover), then moves so the point stays at the frame's centre, as far as the picture reaches.
 */
export async function traceFace({ element, media, canvas, seed, seedLocal, readFrames, signal, onProgress }: {
	element: VideoElement; media: { width: number; height: number }; canvas: { width: number; height: number };
	seed: { x: number; y: number }; seedLocal: number; readFrames: FrameReader; signal?: AbortSignal; onProgress?: (done: number, total: number) => void;
}): Promise<FollowPlan | FollowFailure> {
	const { window, shown, allowed } = followFrame({ element, media, canvas, localTime: seedLocal * TICKS_PER_SECOND });
	if (seed.x < allowed.x || seed.x > allowed.x + allowed.width || seed.y < allowed.y || seed.y > allowed.y + allowed.height) return "outside";
	const base = { shown, ...framePart({ part: allowed, window: { top: window.cy - window.height / 2, height: window.height }, media, canvas }) };

	const duration = element.duration / TICKS_PER_SECOND;
	const speed = clipSpeed(element, TICKS_PER_SECOND);
	const trim = element.trimStart / TICKS_PER_SECOND;
	const localTimes = Array.from({ length: Math.floor(duration * FOLLOW_FPS) + 1 }, (_, index) => Math.min(duration, index / FOLLOW_FPS));
	const frames = await readFrames({ crop: allowed, times: localTimes.map((local) => trim + speed.sourceAt(local)), signal, onProgress });
	if (!frames.length) return "no-media";
	const { width: frameWidth, height: frameHeight } = frames[0];
	const seedIndex = Math.max(0, Math.min(frames.length - 1, Math.round(seedLocal * FOLLOW_FPS)));
	const start = { index: seedIndex, x: ((seed.x - allowed.x) / allowed.width) * frameWidth, y: ((seed.y - allowed.y) / allowed.height) * frameHeight };
	const patch = Math.max(4, Math.round(frameWidth * 0.03));
	if (patchDetail({ frame: frames[seedIndex], x: start.x, y: start.y, half: patch }) < MIN_DETAIL) return "no-detail";
	const track = trackPoint({ frames, seed: start, options: { patch, search: Math.max(8, Math.round(frameWidth * 0.06)) } });
	const samples: FollowSample[] = track.map((sample, index) => ({
		time: localTimes[index] ?? sample.time,
		x: allowed.x + (sample.x / frameWidth) * allowed.width,
		y: allowed.y + (sample.y / frameHeight) * allowed.height,
		lost: sample.lost,
	}));
	// A clip that fills the frame is not zoomed in when the picture is wider (or taller) than the frame, as a
	// landscape talking head on a vertical frame is: it already has room to move. Otherwise a little zoom gives it room.
	const inWindow = behindWindow(element);
	const room = base.shown.width * base.scale > window.width + 1 || base.shown.height * base.scale > window.height + 1;
	const plan = planFaceFollow({ samples, base, allowed, window, canvas, zoom: inWindow ? undefined : room ? 1 : FOLLOW_ZOOM });
	return { scale: plan.scale, zoom: plan.zoom, keys: plan.keys, lostShare: samples.filter(({ lost }) => lost).length / samples.length, inWindow };
}

/**
 * At how many moments the clip has transform keyframes (position, zoom, rotation) that a follow replaces:
 * it writes its own position keys and one zoom, and turns the clip upright. Keys of several properties at
 * one moment (a zoom keyed on X and Y) count once.
 */
export function replacedTransformKeys(current: VideoElement): number {
	const times = new Set<number>();
	for (const path of TRANSFORM_KEYS) {
		const keys = (current.animations?.[path] as { keys?: { time?: unknown }[] } | undefined)?.keys;
		for (const key of Array.isArray(keys) ? keys : []) if (typeof key?.time === "number") times.add(key.time);
	}
	return times.size;
}

/** The clip with the plan's zoom and position keys; its other transform keyframes go, the rest stay. */
export function followedElement({ attachedTo: _, ...current }: VideoElement, plan: FollowPlan): VideoElement {
	const kept = Object.fromEntries(Object.entries(current.animations ?? {}).filter(([path]) => !TRANSFORM_KEYS.includes(path)));
	let followed: VideoElement = {
		...current,
		params: { ...current.params, "transform.scaleX": plan.scale, "transform.scaleY": plan.scale, "transform.rotate": 0 },
		animations: Object.keys(kept).length ? (kept as VideoElement["animations"]) : undefined,
	};
	for (const key of plan.keys) {
		followed = upsertAgentKeyframe(followed, { propertyPath: "transform.positionX", time: key.time, value: key.positionX });
		followed = upsertAgentKeyframe(followed, { propertyPath: "transform.positionY", time: key.time, value: key.positionY });
	}
	return followed;
}
