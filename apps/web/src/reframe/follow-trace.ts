// Face follow without the editor: from a point on the face in a clip's picture, the zoom and position
// keyframes that keep it at the centre of the clip's canvas-locked window, or, for a clip without one (a
// talking head on a vertical frame), at the centre of the frame the clip fills. The editor's click (apply-
// face-follow) and the agent's `face-follow` draft op both use it; the frames are read by the caller's reader.
import { upsertAgentKeyframe } from "@/agent/compound-content";
import { maskAt } from "@/masks/at-time";
import { isCanvasLocked } from "@/masks/canvas-lock";
import { drawnMasks } from "@/masks/modes";
import { clipSourceEnd, clipSpeed, hasSpeedRamp } from "@/retime/curve";
import type { VideoElement } from "@/timeline/types";
import { TICKS_PER_SECOND } from "@/wasm";
import { FOLLOW_ZOOM, planFaceFollow, sourceInWindow, type CanvasWindow, type FollowSample } from "./face-follow";
import { patchDetail, trackPoint, type GrayFrame } from "./point-track";
import { flippedPlace, flipsOf, framePart, type SourceRect } from "./split-layout";

/** Samples a second: enough to follow a face, few enough to read a long clip quickly. */
const FOLLOW_FPS = 10;
const TRANSFORM_KEYS = ["transform.positionX", "transform.positionY", "transform.scaleX", "transform.scaleY", "transform.rotate"];
/** What was cut out between two clips is watched too, up to this many seconds, so the point is not lost over the cut. */
const WATCHED_GAP = 20;
/** Less grey-value spread than this around the point is too flat to follow. */
const MIN_DETAIL = 3;

export type FollowFailure = "not-video" | "no-media" | "outside" | "no-detail" | "gone";
export type FrameRequest = { crop: SourceRect; times: number[]; signal?: AbortSignal; onProgress?: (done: number, total: number) => void };
/** Small grey frames of the clip's media: the `crop` part at each source time (seconds). */
export type FrameReader = (request: FrameRequest) => Promise<GrayFrame[]>;
/**
 * The clip's zoom and its position keys (clip seconds, pixels from the canvas centre). `inWindow`: it
 * moves behind a canvas-locked window; otherwise it fills the whole frame. A flipped clip's keys are for it flipped.
 */
export type FollowPlan = { scale: number; zoom: number; keys: { time: number; positionX: number; positionY: number }[]; lostShare: number; inWindow: boolean };
/** What was found for a clip as it was when its frames were read. */
export type FollowedClip = { clip: VideoElement; plan: FollowPlan };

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

/** The part of the picture a flipped clip shows where it shows `part` unflipped. */
const unflipped = (part: SourceRect, flips: { x: boolean; y: boolean }): SourceRect =>
	({ ...part, x: flips.x ? 1 - part.x - part.width : part.x, y: flips.y ? 1 - part.y - part.height : part.y });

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
	const allowed = element.reframe?.facecam ?? unflipped(sourceInWindow({
		frame: { shown, scale: Math.abs(param("transform.scaleX", 1)), positionX: param("transform.positionX", 0), positionY: param("transform.positionY", 0) },
		window, canvas,
	}), flipsOf(element));
	return { window, shown, allowed };
}

/**
 * Follows the point `seed` (fractions of the source picture, from its top left) from `seedLocal` seconds
 * into the clip through the whole clip, and plans the zoom and position keys. A failure when the point is
 * outside the part the window may show or too flat to follow. A clip without a window first fills the frame
 * (cover), then moves so the point stays at the frame's centre, as far as the picture reaches.
 */
export async function traceFace({ element, ...rest }: Omit<Parameters<typeof traceFaces>[0], "clips" | "seedClip"> & { element: VideoElement }): Promise<FollowPlan | FollowFailure> {
	const plans = await traceFaces({ clips: [element], seedClip: 0, ...rest });
	return typeof plans === "string" ? plans : plans[0];
}

/**
 * As traceFace, through several clips of one recording (the pieces a cut left), in the order of the recording:
 * the point goes on from each to the next, and all get the same zoom. `seedClip` is the one `seed` is on.
 */
export async function traceFaces({ clips, seedClip, media, canvas, seed, seedLocal, readFrames, signal, onProgress }: {
	clips: readonly VideoElement[]; seedClip: number; media: { width: number; height: number }; canvas: { width: number; height: number };
	seed: { x: number; y: number }; seedLocal: number; readFrames: FrameReader; signal?: AbortSignal; onProgress?: (done: number, total: number) => void;
}): Promise<FollowPlan[] | FollowFailure> {
	const element = clips[seedClip];
	const { window, shown, allowed } = followFrame({ element, media, canvas, localTime: seedLocal * TICKS_PER_SECOND });
	if (seed.x < allowed.x || seed.x > allowed.x + allowed.width || seed.y < allowed.y || seed.y > allowed.y + allowed.height) return "outside";
	const base = { shown, ...framePart({ part: allowed, window: { top: window.cy - window.height / 2, height: window.height }, media, canvas }) };

	const parts = clips.map((clip, index) => {
		const duration = clip.duration / TICKS_PER_SECOND;
		const speed = clipSpeed(clip, TICKS_PER_SECOND);
		const end = clipSourceEnd(clip) / TICKS_PER_SECOND, gap = index < clips.length - 1 ? clips[index + 1].trimStart / TICKS_PER_SECOND - end : 0;
		const between = gap <= WATCHED_GAP ? Array.from({ length: Math.max(0, Math.ceil(gap * FOLLOW_FPS) - 1) }, (_, step) => end + (step + 1) / FOLLOW_FPS) : [];
		const localTimes = Array.from({ length: Math.floor(duration * FOLLOW_FPS) + 1 }, (_, index) => Math.min(duration, index / FOLLOW_FPS));
		return { localTimes, between, times: localTimes.map((local) => clip.trimStart / TICKS_PER_SECOND + speed.sourceAt(local)) };
	});
	const total = parts.reduce((sum, { times, between }) => sum + times.length + between.length, 0);
	const frames: GrayFrame[] = [];
	const starts: number[] = [];
	const read = async (times: number[]) => {
		const before = frames.length;
		frames.push(...await readFrames({ crop: allowed, times, signal, onProgress: (done) => onProgress?.(before + done, total) }));
		return frames.length > before;
	};
	for (const { times, between } of parts) {
		starts.push(frames.length);
		if (!await read(times)) return "no-media";
		if (between.length) await read(between);
	}
	const { width: frameWidth, height: frameHeight } = frames[0];
	const seedIndex = starts[seedClip] + Math.max(0, Math.min(parts[seedClip].times.length - 1, Math.round(seedLocal * FOLLOW_FPS)));
	const start = { index: seedIndex, x: ((seed.x - allowed.x) / allowed.width) * frameWidth, y: ((seed.y - allowed.y) / allowed.height) * frameHeight };
	// Large enough for both eyes of a face that fills a part of the picture: one eye alone looks like the other.
	const patch = Math.max(4, Math.round(frameWidth * 0.05));
	if (patchDetail({ frame: frames[seedIndex], x: start.x, y: start.y, half: patch }) < MIN_DETAIL) return "no-detail";
	const track = await trackPoint({ frames, seed: start, signal, options: { patch, search: Math.max(8, Math.round(frameWidth * 0.06)) } });
	const samples = parts.map(({ localTimes }, part): FollowSample[] => track.slice(starts[part], starts[part] + localTimes.length).map((sample, index) => ({
		time: localTimes[index] ?? sample.time,
		x: allowed.x + (sample.x / frameWidth) * allowed.width,
		y: allowed.y + (sample.y / frameHeight) * allowed.height,
		lost: sample.lost,
		...(sample.apart && { apart: true as const }),
	})));
	// A clip that fills the frame is not zoomed in when the picture is wider (or taller) than the frame, as a
	// landscape talking head on a vertical frame is: it already has room to move. Otherwise a little zoom gives it room.
	const inWindow = behindWindow(element);
	const room = base.shown.width * base.scale > window.width + 1 || base.shown.height * base.scale > window.height + 1;
	const plan = (of: FollowSample[], zoom?: number) => planFaceFollow({ samples: of, base, allowed, window, canvas, zoom });
	const zoom = inWindow ? plan(samples.flat()).zoom : room ? 1 : FOLLOW_ZOOM;
	const centre = { x: window.cx - canvas.width / 2, y: window.cy - canvas.height / 2 };
	return samples.map((of, index) => {
		const { keys, ...frame } = plan(of, zoom), flips = flipsOf(clips[index]);
		return { ...frame, keys: keys.map((key) => flippedPlace(key, flips, centre)), lostShare: of.filter(({ lost }) => lost).length / of.length, inWindow };
	});
}

/**
 * The plan for `clip` out of what was found before it was cut or trimmed: its own when it is as it was, else the
 * part of the one that played the same seconds of the recording. Undefined when none did.
 */
export function planForClip(clip: VideoElement, found: readonly FollowedClip[]): FollowPlan | undefined {
	const same = found.find(({ clip: was }) => was.mediaId === clip.mediaId && was.trimStart === clip.trimStart && was.duration === clip.duration && JSON.stringify(was.retime) === JSON.stringify(clip.retime));
	if (same) return same.plan;
	if (hasSpeedRamp(clip.retime)) return undefined;
	const rate = clipSpeed(clip).maxRate, length = clip.duration / TICKS_PER_SECOND;
	for (const { clip: was, plan } of found) {
		if (was.mediaId !== clip.mediaId || hasSpeedRamp(was.retime) || clipSpeed(was).maxRate !== rate) continue;
		const from = (clip.trimStart - was.trimStart) / rate / TICKS_PER_SECOND;
		if (from < -0.001 || from + length > was.duration / TICKS_PER_SECOND + 0.001 || !plan.keys.length) continue;
		const at = (time: number) => {
			const next = plan.keys.findIndex((key) => key.time >= time);
			const b = plan.keys[next < 0 ? plan.keys.length - 1 : next], a = plan.keys[next < 0 ? plan.keys.length - 1 : Math.max(0, next - 1)];
			const share = b.time > a.time ? (time - a.time) / (b.time - a.time) : 0;
			return { time: time - from, positionX: a.positionX + (b.positionX - a.positionX) * share, positionY: a.positionY + (b.positionY - a.positionY) * share };
		};
		const inside = plan.keys.filter(({ time }) => time > from && time < from + length).map((key) => ({ ...key, time: key.time - from }));
		return { ...plan, keys: [{ ...at(from), time: 0 }, ...inside, { ...at(from + length), time: length }] };
	}
	return undefined;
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
	const flips = flipsOf(current);
	let followed: VideoElement = {
		...current,
		params: { ...current.params, "transform.scaleX": flips.x ? -plan.scale : plan.scale, "transform.scaleY": flips.y ? -plan.scale : plan.scale, "transform.rotate": 0 },
		animations: Object.keys(kept).length ? (kept as VideoElement["animations"]) : undefined,
	};
	for (const key of plan.keys) {
		followed = upsertAgentKeyframe(followed, { propertyPath: "transform.positionX", time: key.time, value: key.positionX });
		followed = upsertAgentKeyframe(followed, { propertyPath: "transform.positionY", time: key.time, value: key.positionY });
	}
	return followed;
}
