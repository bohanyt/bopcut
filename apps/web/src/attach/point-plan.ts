// A clip that follows a point in a video's picture: which moments of the video to look at, and the clip's
// keyframes from where the point was then (pure). The editor and the agent both use it; see point-path.ts for
// how the keyframes are written, and reframe/track-through.ts for how the point is found.
import { getChannel, setChannel } from "@/animation";
import { clipSpeed } from "@/retime/curve";
import type { SceneTracks, TimelineElement, VideoElement } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";
import { elementsById, ownPoseAt, poseAt } from "./follow";
import { attachFailure, reattached, withClips } from "./links";
import { inPicture, type LostStretch, lostStretches, onCanvas, pathKeys, type PathSample, withPath } from "./point-path";

type Point = { x: number; y: number };
type Size = { width: number; height: number };

/** What is followed: a place in the picture (shares of it, from its top left) of the video at a moment of the timeline (ticks). */
export interface PointPick {
	follower: string;
	video: string;
	at: number;
	point: Point;
	/** It follows a point of this video already and is put back on it: it stays as far from it as it is. */
	again?: boolean;
	/** Its keyframes up to this moment of the timeline stay as they are. */
	keep?: number;
	/** How far from the point it goes, in canvas pixels; else it stays as far from it as it is at the pick. */
	offset?: Point;
}

/** The moments to look for the point at, in ticks of the timeline, and in seconds of the video's file. */
export interface PointTimes { before: number[]; at: number; after: number[]; sourceOf: (time: number) => number }

const endOf = ({ startTime, duration }: TimelineElement) => startTime + duration;
/** The time a clip and a video are both there: from a moment of the timeline up to, not with, another. */
export const sharedTime = (clip: TimelineElement, video: TimelineElement): { from: number; to: number } =>
	({ from: Math.max(clip.startTime, video.startTime), to: Math.min(endOf(clip), endOf(video)) });

export const isVideo = (element: TimelineElement | undefined): element is VideoElement => element?.type === "video";

/** The size of a video's picture on the canvas at scale 1: whole inside it. */
export const fittedSize = (media: Size, canvas: Size): Size => {
	const fit = Math.min(canvas.width / media.width, canvas.height / media.height);
	return { width: media.width * fit, height: media.height * fit };
};

/** Every frame of the project while both clips are there, counted from the moment of the pick. Undefined when that moment is not one of them. */
export function pointTimes({ tracks, pick, fps }: { tracks: SceneTracks; pick: PointPick; fps: { numerator: number; denominator: number } }): PointTimes | undefined {
	const clips = elementsById(tracks);
	const follower = clips.get(pick.follower), video = clips.get(pick.video);
	if (!follower || !isVideo(video)) return undefined;
	const { from, to } = sharedTime(follower, video);
	if (pick.at < from || pick.at >= to) return undefined;
	const frame = (TICKS_PER_SECOND * fps.denominator) / fps.numerator;
	const first = Math.max(from, (pick.keep ?? Number.NEGATIVE_INFINITY) + 1);
	const times = (count: number, way: 1 | -1) => Array.from({ length: Math.max(0, count) }, (_, i) => Math.round(pick.at + way * (i + 1) * frame));
	const speed = clipSpeed(video);
	return {
		before: times(Math.ceil((pick.at - first) / frame), -1).filter((time) => time >= first).reverse(),
		at: pick.at,
		after: times(Math.ceil((to - pick.at) / frame), 1).filter((time) => time < to),
		sourceOf: (time) => (video.trimStart + speed.sourceAt(time - video.startTime)) / TICKS_PER_SECOND,
	};
}

/** What of the two clips the moments and the pick depend on: with another answer the point was looked for at the wrong ones, or the clip was let go. */
export function timedAs(tracks: SceneTracks, { follower, video }: PointPick): string | undefined {
	const clips = elementsById(tracks);
	const [one, other] = [clips.get(follower), clips.get(video)];
	return one && isVideo(other) ? JSON.stringify([one.startTime, one.duration, one.attachedTo?.to, other.startTime, other.duration, other.trimStart, other.retime, other.mediaId]) : undefined;
}

/** How far the clip may be from where the point was measured, in pixels of a canvas 1080 wide or high. */
const CLOSE = 0.6;

export interface PointFollowed {
	tracks: SceneTracks;
	keys: number;
	/** In ticks of the timeline. */
	lost: LostStretch[];
	/** The share of the frames looked at where it was not seen. */
	lostShare: number;
	/** How many canvas pixels the point went, all in all, while the video stands still. */
	travel: number;
	/** The clip moved by itself before: its keyframes of its position, or the rule for it, made way for these. */
	replaced: boolean;
}
export type PointRefusal = "gone" | "loop" | "tooSmall";

/** The scene's tracks with the clip on the point. `seen`: where in the picture it was at each moment, in order of time. */
export function withPoint({ tracks, pick, seen, media, canvas }: {
	tracks: SceneTracks; pick: PointPick; seen: readonly (Point & { time: number; lost: boolean })[]; media: Size; canvas: Size;
}): PointFollowed | PointRefusal {
	const clips = elementsById(tracks);
	const was = clips.get(pick.follower), video = clips.get(pick.video);
	if (!was || !isVideo(video)) return "gone";
	const picture = fittedSize(media, canvas);
	const link = pick.again ? was.attachedTo : undefined;
	const goesOn = link?.offset && link.to.includes(video.id) ? { rest: link.rest, offset: link.offset } : undefined;
	if (!goesOn) {
		const why = attachFailure({ tracks, id: was.id, to: video.id, time: pick.at });
		if (why) return why === "noPlace" ? "gone" : why;
	}
	const attached = goesOn ? tracks : reattached({ tracks, ids: [was.id], to: video.id, time: pick.at });
	const rest = goesOn?.rest ?? poseAt(video, tracks, pick.at, false);
	const offset = goesOn?.offset ?? pick.offset ?? (() => {
		const there = poseAt(was, tracks, pick.at, false), point = onCanvas(pick.point, rest, picture);
		return { x: there.x - point.x, y: there.y - point.y };
	})();
	const path = seen.map(({ time, lost, ...at }): PathSample => {
		const { x, y } = onCanvas(at, rest, picture);
		return { time: time - was.startTime, x: x + offset.x, y: y + offset.y, lost };
	});
	const keys = pathKeys(path, (CLOSE * Math.min(canvas.width, canvas.height)) / 1080);
	const after = goesOn && pick.keep !== undefined && pick.keep >= was.startTime ? pick.keep - was.startTime : undefined;
	const until = goesOn ? sharedTime(was, video).to - was.startTime : undefined;
	const found = path.filter(({ lost }) => !lost);
	return {
		tracks: withClips(attached, (element) => element.id !== was.id ? element : {
			...element, attachedTo: { to: element.attachedTo!.to, rest, offset },
			animations: withPath({ animations: element.animations, keys, after, until }),
		} as TimelineElement),
		keys: keys.x.length,
		lost: keys.lost.map(({ from, to }) => ({ from: from + was.startTime, to: to + was.startTime })),
		lostShare: path.length > 0 ? 1 - found.length / path.length : 1,
		replaced: !goesOn && PATHS.some((propertyPath) => !!getChannel({ animations: was.animations, propertyPath })),
		travel: Math.round(found.reduce((sum, { x, y }, i) => (i === 0 ? 0 : sum + Math.hypot(x - found[i - 1].x, y - found[i - 1].y)), 0)),
	};
}

/**
 * From which moment a clip that follows a point is put back on it when the point is picked again at `at`: from where
 * it was lost, while it waits there; else from that frame on. The last moment whose keyframes stay; undefined: none do.
 */
export function keptUntil(follower: TimelineElement, at: number, fps: { numerator: number; denominator: number }): number | undefined {
	const waiting = waitingAt(follower, at);
	const keep = waiting ? waiting.from : Math.round(at - (TICKS_PER_SECOND * fps.denominator) / fps.numerator);
	const keys = positionKeys(follower);
	// Nothing was found before it: it starts anew.
	return keys.some((time) => time <= keep) && !(waiting && keys[0] === waiting.from) ? keep : undefined;
}
/** The stretch in which it waits at a moment, both in ticks of the timeline. */
export function waitingAt(follower: TimelineElement, at: number): LostStretch | undefined {
	return lostStretches(follower).map(({ from, to }) => ({ from: from + follower.startTime, to: to + follower.startTime })).find(({ from, to }) => at >= from && at < to);
}
const PATHS = ["transform.positionX", "transform.positionY"] as const;
/** The moments of the timeline it has keyframes of its position at. */
const positionKeys = ({ animations, startTime }: TimelineElement): number[] => getChannel({ animations, propertyPath: PATHS[0] })?.keys.map(({ time }) => time + startTime) ?? [];

/** The clip follows the point no more, nor its video: it stays where it is seen at `time` (ticks of the timeline). */
export function withoutPoint({ tracks, id, time, space = false }: { tracks: SceneTracks; id: string; time: number; space?: boolean }): SceneTracks {
	return withClips(reattached({ tracks, ids: [id], time, space }), (element) => {
		if (element.id !== id) return element;
		const { x, y } = ownPoseAt(element, Math.max(0, Math.min(time - element.startTime, element.duration)));
		return {
			...element, params: { ...element.params, [PATHS[0]]: Math.round(x * 100) / 100, [PATHS[1]]: Math.round(y * 100) / 100 },
			animations: PATHS.reduce((animations, propertyPath) => setChannel({ animations, propertyPath, channel: undefined }), element.animations),
		} as TimelineElement;
	});
}

/** Where in its video's picture the point is that the clip follows, at a moment of the timeline, as its keyframes say. */
export function pointNow({ follower, video, at, media, canvas }: { follower: TimelineElement; video: TimelineElement; at: number; media: Size; canvas: Size }): Point | undefined {
	const link = follower.attachedTo;
	if (!link?.offset || !link.to.includes(video.id)) return undefined;
	const { x, y } = ownPoseAt(follower, Math.max(0, Math.min(at - follower.startTime, follower.duration)));
	return inPicture({ x: x - link.offset.x, y: y - link.offset.y }, link.rest, fittedSize(media, canvas));
}
