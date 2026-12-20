// Before a draft with `follow-point` ops runs, the editor (or the server, with ffmpeg) reads the video's frames
// and follows the point: the op then puts the clip on it (draft-ops/follow-point), or fails alone with the reason.
import { hasPlace } from "@/attach/links";
import { alongPaths } from "@/attach/point-growth";
import { isVideo, pointNow, type PointPick, type PointSample, pointTimes, type PointTimes } from "@/attach/point-plan";
import { type GraySource, pointedAt, trackThrough } from "@/reframe/track-through";
import type { SceneTracks, TimelineElement, TScene } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";
import type { DraftOp } from "./draft";
import { type AgentMatch, resolveMatch } from "./scene-graph";

type Fps = { numerator: number; denominator: number };
type Place = { x: number; y: number };
export type FollowPointOp = { op: "follow-point"; match: AgentMatch; video: AgentMatch; point: Place; at?: number; offset?: Place; size?: boolean; turn?: boolean; from?: number };
/** Where a point of a video was found, by the moments of the timeline (ticks) it was looked for at. */
export interface PointSeen {
	at: number;
	point: Place;
	seen: ReadonlyMap<number, Omit<PointSample, "time">>;
	/** With `from`, for a clip that grows or turns along: how the thing is at `at` against the last keyframe that stays. */
	since?: PointPick["since"];
	/** What of the video the moments depend on, and the size of its picture. */
	timing: string;
	media: { width: number; height: number };
}

export const videoTiming = (video: TimelineElement): string => JSON.stringify([video.startTime, video.duration, video.trimStart, "retime" in video ? video.retime : null, "mediaId" in video ? video.mediaId : null]);
const fraction = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;
const seconds = (ticks: number) => Math.round((ticks / TICKS_PER_SECOND) * 1000) / 1000;

/** The project's frame that shows at a moment of the timeline, as ticks. */
export const frameAt = (time: number, { numerator, denominator }: Fps): number => {
	const frame = (TICKS_PER_SECOND * denominator) / numerator;
	return Math.round(Math.floor((time * TICKS_PER_SECOND) / frame + 1e-3) * frame);
};

/** When the clip that will follow is there: one of the timeline, or one this draft adds before the op. */
function followerOf(op: FollowPointOp, { scenes, rootSceneId, earlier }: { scenes: TScene[]; rootSceneId: string; earlier: readonly DraftOp[] }): Pick<TimelineElement, "startTime" | "duration"> | null {
	const found = resolveMatch(scenes, rootSceneId, op.match);
	if ("hit" in found) return found.hit.sceneId === rootSceneId && hasPlace(found.hit.element) ? found.hit.element : null;
	const added = earlier.findLast((each) => each.op === "add" && !!op.match?.agentId && each.element?.agent_id === op.match.agentId);
	const { start, duration } = (added as { element?: { start?: unknown; duration?: unknown } } | undefined)?.element ?? {};
	if (typeof start !== "number" || !Number.isFinite(start)) return null;
	return { startTime: start * TICKS_PER_SECOND, duration: typeof duration === "number" && Number.isFinite(duration) ? duration * TICKS_PER_SECOND : Number.MAX_SAFE_INTEGER / 2 } as Pick<TimelineElement, "startTime" | "duration">;
}

/**
 * What following the point of `op` finds, or why it cannot be followed, as a message. Undefined: one of its clips is
 * not there (the op itself says so then). `open` gives the video to read frames from, null when its file is not there.
 */
export async function pointForDraft({ op, earlier, scenes, rootSceneId, fps, canvas, sizeOf, open, signal }: {
	op: FollowPointOp; earlier: readonly DraftOp[]; scenes: TScene[]; rootSceneId: string; fps: Fps; canvas: { width: number; height: number };
	sizeOf: (mediaId: string) => { width?: number; height?: number } | undefined; open: (mediaId: string) => Promise<GraySource | null>; signal?: AbortSignal;
}): Promise<PointSeen | string | undefined> {
	const found = resolveMatch(scenes, rootSceneId, op.video);
	const follower = followerOf(op, { scenes, rootSceneId, earlier });
	if (!("hit" in found) || found.hit.sceneId !== rootSceneId || !isVideo(found.hit.element) || !follower) return undefined;
	const video = found.hit.element;
	if (follower === video) return undefined;
	const { point } = op;
	if (!point || typeof point !== "object" || !fraction(point.x) || !fraction(point.y)) return "point must be {x, y} in fractions of the video's picture, from its top left";
	if (op.offset !== undefined) {
		if (!op.offset || typeof op.offset !== "object" || !Number.isFinite(op.offset.x) || !Number.isFinite(op.offset.y)) return "offset must be {x, y} in canvas pixels, how far from the point the clip's centre goes";
		if (op.from !== undefined) return "offset cannot go with from: the clip stays as far from the point as it is";
	}
	for (const key of ["size", "turn"] as const) {
		if (op[key] !== undefined && typeof op[key] !== "boolean") return `${key} must be true or false`;
		if (op[key] !== undefined && op.from !== undefined) return `${key} cannot go with from: the clip goes on as it did`;
	}
	const from = Math.max(follower.startTime, video.startTime), to = Math.min(follower.startTime + follower.duration, video.startTime + video.duration);
	if (to <= from) return "the two clips are never there at the same time";
	if (op.at !== undefined && !(typeof op.at === "number" && Number.isFinite(op.at) && op.at * TICKS_PER_SECOND >= from && op.at * TICKS_PER_SECOND < to)) return `at must be root timeline seconds at which both clips are there, from ${seconds(from)} to ${seconds(to)}`;
	const keep = keepOf(op, fps);
	if (typeof keep === "string") return keep;
	const at = Math.max(from, op.at !== undefined ? frameAt(op.at, fps) : op.from !== undefined ? frameAt(op.from, fps) : from);
	if (at >= to || (keep !== undefined && at <= keep)) return `at cannot be before from, and from must be before ${seconds(to)}`;
	const size = sizeOf(video.mediaId);
	if (!size?.width || !size.height) return "the video's media is not loaded";
	const media = { width: size.width, height: size.height };

	// The clip as it will be, over this video: only the times count here.
	const tracks = { overlay: [{ elements: [{ ...follower, id: FOLLOWER }, video] }], main: { elements: [] }, audio: [] } as unknown as SceneTracks;
	const pick: PointPick = { follower: FOLLOWER, video: video.id, at, point, ...(keep !== undefined && { keep }) };
	const times = pointTimes({ tracks, pick, fps }) as PointTimes;
	let source: GraySource | null = null;
	try {
		source = await open(video.mediaId);
		if (!source) return "the video's file is not there";
		const going = keep !== undefined && keep >= video.startTime && "attachedTo" in follower && alongPaths(follower.attachedTo ?? {}).length > 0 ? follower as TimelineElement : undefined;
		const known = going && pointNow({ follower: going, video, at: keep!, media, canvas });
		const { scale, turn } = known ? await pointedAt({ source, known: { at: times.sourceOf(keep!), point: known }, at: times.sourceOf(at), point, signal }) : { scale: 1, turn: 0 };
		const tracked = await trackThrough({ source, before: times.before.map(times.sourceOf), at: times.sourceOf(at), after: times.after.map(times.sourceOf), point, signal });
		if (tracked === "no-detail") return "too little detail at point to follow; point at an edge or a corner of the thing, not at a plain part of it";
		if (tracked === "no-media") return "the video's frames could not be read";
		const seen = new Map<number, Omit<PointSample, "time">>([
			...tracked.before.map((place, i) => [times.before[i], place] as const), [at, { ...point, lost: false }] as const,
			...tracked.after.map((place, i) => [times.after[i], place] as const),
		]);
		return { at, point, seen, ...(known && { since: { scale, turn } }), timing: videoTiming(video), media };
	} catch (error) {
		if (signal?.aborted) throw error;
		return `the video's frames could not be read: ${error instanceof Error ? error.message : String(error)}`;
	} finally {
		source?.close();
	}
}
const FOLLOWER = "the clip that follows";

/** With `from`, the last moment whose keyframes stay: the frame before it. */
export function keepOf({ from }: Pick<FollowPointOp, "from">, fps: Fps): number | string | undefined {
	if (from === undefined) return undefined;
	if (typeof from !== "number" || !Number.isFinite(from) || from < 0) return "from must be root timeline seconds: the keyframes before it stay";
	return Math.round(frameAt(from, fps) - (TICKS_PER_SECOND * fps.denominator) / fps.numerator);
}
