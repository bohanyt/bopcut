// A clip that follows a point in a video's picture: which moments of the video to look at, and the clip's
// keyframes from where the point was then (pure). The editor and the agent both use it; see point-path.ts for
// how the keyframes are written, and reframe/track-through.ts for how the point is found.
import { getChannel, setChannel } from "@/animation";
import { MIN_TRANSFORM_SCALE } from "@/animation/transform";
import { clipSpeed } from "@/retime/curve";
import type { SceneTracks, TimelineElement, VideoElement } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";
import { elementsById, ownPoseAt, poseAt } from "./follow";
import { attachFailure, reattached, withClips } from "./links";
import { alongPaths, type Grown, grownBy, grownOf, keysTimes, SAME, SIZE_PATHS, steadyGrowth, TURN_PATH } from "./point-growth";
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
	/** It also grows, or turns, with the thing at the point. Picked again, it goes on as it did. */
	size?: boolean;
	turn?: boolean;
	/** Picked again: how the thing is at the pick against where it was lost (radians, as it is tracked). */
	since?: { scale: number; turn: number };
}
/** Where the point was at a moment, and against the pick how large what is around it was and how far turned (radians). */
export type PointSample = Point & { time: number; lost: boolean; score?: number; scale?: number; turn?: number };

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
/** The same for how many times as large it is, and how many degrees it has turned. */
const CLOSE_SIZE = 0.006;
const CLOSE_TURN = 0.4;

export interface PointFollowed {
	tracks: SceneTracks;
	keys: number;
	/** In ticks of the timeline. */
	lost: LostStretch[];
	/** The share of the frames looked at where it was not seen. */
	lostShare: number;
	/** How many canvas pixels the point went, all in all, while the video stands still. */
	travel: number;
	/** The clip moved (or grew, or turned) by itself before: its keyframes for that, or the rule for it, made way for these. */
	replaced: boolean;
	/** For a clip that grows, or turns, with the point: from how much to how much, in times its size and in degrees of its turn at the pick. */
	size?: [number, number];
	turn?: [number, number];
}
export type PointRefusal = "gone" | "loop" | "tooSmall";

const PATHS = ["transform.positionX", "transform.positionY"] as const;
/** A clip standing still as it is at a moment of it (ticks), without its keyframes for these settings. */
function heldAt(element: TimelineElement, paths: readonly string[], localTime: number): TimelineElement {
	const { x, y, scaleX, scaleY, rotate } = ownPoseAt(element, Math.max(0, Math.min(localTime, element.duration)));
	const now: Record<string, number> = { [PATHS[0]]: Math.round(x * 100) / 100, [PATHS[1]]: Math.round(y * 100) / 100, [SIZE_PATHS[0]]: scaleX, [SIZE_PATHS[1]]: scaleY, [TURN_PATH]: rotate };
	return {
		...element, params: { ...element.params, ...Object.fromEntries(paths.map((path) => [path, now[path]])) },
		animations: paths.reduce((animations, propertyPath) => setChannel({ animations, propertyPath, channel: undefined }), element.animations),
	} as TimelineElement;
}

/** The scene's tracks with the clip on the point. `seen`: where in the picture it was at each moment, in order of time. */
export function withPoint({ tracks, pick, seen, media, canvas }: {
	tracks: SceneTracks; pick: PointPick; seen: readonly PointSample[]; media: Size; canvas: Size;
}): PointFollowed | PointRefusal {
	const clips = elementsById(tracks);
	const was = clips.get(pick.follower), video = clips.get(pick.video);
	if (!was || !isVideo(video)) return "gone";
	const picture = fittedSize(media, canvas);
	const link = pick.again ? was.attachedTo : undefined;
	const goesOn = link?.offset && link.to.includes(video.id) ? { ...link, offset: link.offset } : undefined;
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
	// What it grew and turned with before is not its own; from here on the clip is as it is seen at the pick.
	const own = goesOn ? was : heldAt(elementsById(attached).get(was.id)!, alongPaths(was.attachedTo ?? {}), pick.at - was.startTime);
	const then = ownPoseAt(own, pick.at - was.startTime);
	const along = goesOn ? { size: goesOn.size, turn: goesOn.turn } : { size: pick.size ? then.scaleX : undefined, turn: pick.turn ? then.rotate : undefined };
	const [isSized, isTurned] = [along.size !== undefined, along.turn !== undefined];
	const width = along.size ?? 1, height = (width * then.scaleY) / then.scaleX;
	const least = MIN_TRANSFORM_SCALE / Math.min(Math.abs(width), Math.abs(height));
	// In a picture seen in a mirror things turn the other way.
	const degrees = (rest.scaleX * rest.scaleY < 0 ? -180 : 180) / Math.PI;
	// Picked again, it is counted on from how the thing was where the keyframes that stay end.
	const kept = goesOn ? grownOf(goesOn, ownPoseAt(was, Math.max(0, (pick.keep ?? pick.at) - was.startTime))) : SAME;
	const since = { scale: kept.scale * (pick.since?.scale ?? 1), turn: kept.turn + degrees * (pick.since?.turn ?? 0) };
	const grown = isSized || isTurned ? steadyGrowth(seen.map(({ lost, score, scale = 1, turn = 0 }) => ({ lost, score, scale, turn: turn * degrees }))).map(({ scale, turn }): Grown =>
		({ scale: isSized ? Math.max(least, since.scale * scale) : 1, turn: isTurned ? since.turn + turn : 0 })) : undefined;

	const points = seen.map((at) => onCanvas(at, rest, picture));
	const path = seen.map(({ time, lost }, i): PathSample => {
		const away = grown ? grownBy(offset, grown[i]) : offset;
		return { time: time - was.startTime, x: points[i].x + away.x, y: points[i].y + away.y, lost };
	});
	const close = (CLOSE * Math.min(canvas.width, canvas.height)) / 1080;
	const keys = pathKeys(path, close);
	const after = goesOn && pick.keep !== undefined && pick.keep >= was.startTime ? pick.keep - was.startTime : undefined;
	const until = goesOn ? sharedTime(was, video).to - was.startTime : undefined;
	const found = points.filter((_, i) => !seen[i].lost);
	// The same moments make both: a size and a turn are written as a way of their own.
	const [perSize, perTurn] = [close / CLOSE_SIZE, close / CLOSE_TURN];
	const growth = grown && pathKeys(grown.map(({ scale, turn }, i): PathSample => ({ time: path[i].time, lost: path[i].lost, x: scale * perSize, y: turn * perTurn })), close);
	let animations = withPath({ animations: own.animations, keys, after, until });
	if (growth && isSized) animations = withPath({ animations, keys: { x: keysTimes(growth.x, width / perSize, 0, 1e5), y: keysTimes(growth.x, height / perSize, 0, 1e5) }, paths: { x: SIZE_PATHS[0], y: SIZE_PATHS[1] }, after, until });
	if (growth && isTurned) animations = withPath({ animations, keys: { x: keysTimes(growth.y, 1 / perTurn, along.turn), y: [] }, paths: { x: TURN_PATH }, after, until });
	const range = (of: (grown: Grown) => number): [number, number] => { const all = grown!.filter((_, i) => !seen[i].lost).map(of); return [Math.min(...all), Math.max(...all)]; };
	const moved = [...PATHS, ...alongPaths(along)];
	return {
		tracks: withClips(attached, (element) => element.id !== was.id ? element : {
			...own, attachedTo: { to: element.attachedTo!.to, rest, offset, ...(isSized && { size: along.size }), ...(isTurned && { turn: along.turn }) },
			animations,
		} as TimelineElement),
		keys: keys.x.length,
		lost: keys.lost.map(({ from, to }) => ({ from: from + was.startTime, to: to + was.startTime })),
		lostShare: path.length > 0 ? 1 - found.length / path.length : 1,
		replaced: !goesOn && moved.some((propertyPath) => !!getChannel({ animations: was.animations, propertyPath })),
		...(found.length > 0 && isSized && { size: range(({ scale }) => scale) }), ...(found.length > 0 && isTurned && { turn: range(({ turn }) => turn) }),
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
/** The moments of the timeline it has keyframes of its position at. */
const positionKeys = ({ animations, startTime }: TimelineElement): number[] => getChannel({ animations, propertyPath: PATHS[0] })?.keys.map(({ time }) => time + startTime) ?? [];

/** The clip follows the point no more, nor its video: it stays where it is seen at `time` (ticks of the timeline). */
export function withoutPoint({ tracks, id, time, space = false }: { tracks: SceneTracks; id: string; time: number; space?: boolean }): SceneTracks {
	const along = alongPaths(elementsById(tracks).get(id)?.attachedTo ?? {});
	return withClips(reattached({ tracks, ids: [id], time, space }), (element) => element.id === id ? heldAt(element, [...PATHS, ...along], time - element.startTime) : element);
}

/** Where in its video's picture the point is that the clip follows, at a moment of the timeline, as its keyframes say. */
export function pointNow({ follower, video, at, media, canvas }: { follower: TimelineElement; video: TimelineElement; at: number; media: Size; canvas: Size }): Point | undefined {
	const link = follower.attachedTo;
	if (!link?.offset || !link.to.includes(video.id)) return undefined;
	const own = ownPoseAt(follower, Math.max(0, Math.min(at - follower.startTime, follower.duration)));
	const away = grownBy(link.offset, grownOf(link, own));
	return inPicture({ x: own.x - away.x, y: own.y - away.y }, link.rest, fittedSize(media, canvas));
}
