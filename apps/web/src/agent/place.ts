// `place` on an agent's clip: a point of its picture lands on a point of the frame, or of another clip's picture,
// this wide. On another clip it is attached to it as well, so it stays on the point however that one is moved,
// zoomed or turned (see attach/follow). Points are fractions of the file's whole picture, as look_at_media shows
// them with `grid`; crop, flip, turn, size and fit are worked out here.
import { getChannel, hasKeyframesForPath } from "@/animation";
import { isScalarChannel } from "@/animation/interpolation";
import { mapKeyValues } from "@/animation/map-key-values";
import { MIN_TRANSFORM_SCALE } from "@/animation/transform";
import { elementsById, ownPoseAt, poseAt } from "@/attach/follow";
import { withClips } from "@/attach/links";
import { placed, type Pose, POSE_PATHS } from "@/attach/pose";
import { shownMediaSize } from "@/media/picture-box";
import { getElementBounds } from "@/preview/element-bounds";
import { readPlace3d } from "@/space3d/place";
import { sceneCameraAt } from "@/space3d/scene-objects";
import { project } from "@/space3d/sight";
import type { SceneTracks, TimelineElement } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";
import { isFraction } from "./seen-point";

type Point = { x: number; y: number };
type Size = { width: number; height: number };
/** A point in fractions of a picture, from its top left: `{x, y}` or `[x, y]`. */
export type AgentPoint = Point | [number, number];
export type AgentPlace = {
	/** The clip of the same timeline (agent_id or id) it is put on, which it then follows; left out: the frame. */
	on?: string;
	/** Where it goes, in the whole picture of `on` or in the frame. */
	point: AgentPoint;
	/** Its own point that lands there, in its whole picture; its middle by default. */
	its?: AgentPoint;
	/** How wide its whole picture gets: up to 5, times the width of that of `on` (or of the frame); from 10, canvas pixels. */
	width?: number;
	/** The second of the timeline at which it lies there; by default the first at which both show. */
	at?: number;
};
type Place = { on?: string; point: Point; its: Point; width?: number; at?: number };

/** What is known beside the timeline: how large pictures are. */
export type PlaceFacts = { canvas: Size; sizeOf?: (mediaId: string) => Size | undefined; isModel?: (mediaId: string) => boolean; /** What measures text; by default the browser's. */ textContext?: CanvasRenderingContext2D };
/** Where it landed: its point in fractions of the frame, how large its whole picture is there (canvas pixels), and the part of the frame that takes, [x, y, width, height]. */
export type Placed = { on?: string; at: number; x: number; y: number; width: number; height: number; area: number[] };

const FORM = '{"on": "photo", "point": {"x": 0.6, "y": 0.3}, "its": {"x": 0.5, "y": 0.6}, "width": 0.25}';
const KEYS = ["on", "point", "its", "width", "at"];
const SHARE_MOST = 5, PIXELS_LEAST = 10;

export function parsePlace(value: unknown, label: string): Place {
	const wrong: (why: string) => never = (why) => { throw new Error(`place: ${why} (${label})`); };
	if (!value || typeof value !== "object" || Array.isArray(value)) return wrong(`it is an object such as ${FORM}`);
	const given = value as Record<string, unknown>, unknown = Object.keys(given).filter((key) => !KEYS.includes(key));
	if (unknown.length) return wrong(`no field ${unknown.join(", ")}; it takes on (the clip it goes on; left out, the frame), point, its, width and at, such as ${FORM}`);
	const pointOf = (key: "point" | "its", whose: string): Point => {
		const raw = given[key], [x, y] = Array.isArray(raw) && raw.length === 2 ? raw : [(raw as Point | null)?.x, (raw as Point | null)?.y];
		if (!isFraction(x) || !isFraction(y)) return wrong(`${key} is a point of ${whose}, {"x", "y"} in fractions of the whole picture from its top left, 0 to 1${typeof x === "number" && typeof y === "number" ? `; ${x}, ${y} is not: divide pixels by the picture's width and height` : ""}. look_at_media with grid shows them`);
		return { x, y };
	};
	const { on, width, at } = given;
	if (on !== undefined && (typeof on !== "string" || !on)) return wrong('on is the agent_id or id of the clip it goes on, such as "photo"');
	if (width !== undefined && !(typeof width === "number" && Number.isFinite(width) && width > 0 && (width <= SHARE_MOST || width >= PIXELS_LEAST))) {
		return wrong(`width is how wide its whole picture gets: a share of the width of ${on ?? "the frame"}, such as 0.25, or pixels, such as 300`);
	}
	if (at !== undefined && !(typeof at === "number" && Number.isFinite(at) && at >= 0)) return wrong("at is a second of the timeline, 0 or more");
	return {
		...(on !== undefined && { on: on as string }), point: pointOf("point", on === undefined ? "the frame" : `the picture of ${on}`), its: given.its === undefined ? { x: 0.5, y: 0.5 } : pointOf("its", "its own picture"),
		...(width !== undefined && { width: width as number }), ...(at !== undefined && { at: at as number }),
	};
}

const STILL: Pose = { x: 0, y: 0, z: 0, rotate: 0, rotateX: 0, rotateY: 0, scaleX: 1, scaleY: 1 };
const nameOf = (clip: TimelineElement) => clip.agentId ?? clip.name;

/** A clip's whole picture at scale 1: its size in canvas pixels, and how far its middle is from the clip's place. `shown`: the part a cropping box leaves. */
function pictureOf(clip: TimelineElement, localTime: number, { canvas, sizeOf, isModel, textContext }: PlaceFacts): Size & { middle: Point; shown: Size } {
	const mediaId = (clip as { mediaId?: unknown }).mediaId;
	if (typeof mediaId === "string" && isModel?.(mediaId)) throw new Error(`${nameOf(clip)} is a 3D model, which has no picture with points; place it with its params and attachTo`);
	if ((clip.type === "image" || clip.type === "video") && typeof mediaId === "string") {
		const media = sizeOf?.(mediaId), shown = media && shownMediaSize(clip, media);
		if (!media || !shown) throw new Error(`the size of the picture of ${nameOf(clip)} is not known here; place it with params`);
		// The box is fitted into the frame; the picture in it is as large as it is in the box.
		const fit = Math.min(canvas.width / shown.width, canvas.height / shown.height);
		return { width: media.width * fit, height: media.height * fit, middle: { x: 0, y: 0 }, shown: { width: shown.width * fit, height: shown.height * fit } };
	}
	const { attachedTo: _, animations, ...rest } = clip;
	const own = Object.values(POSE_PATHS) as string[];
	const still = {
		...rest, hidden: false, params: { ...clip.params, ...Object.fromEntries(Object.entries(POSE_PATHS).map(([key, path]) => [path, STILL[key as keyof Pose]])) },
		animations: animations && Object.fromEntries(Object.entries(animations).filter(([path]) => !own.includes(path))),
	} as unknown as TimelineElement;
	const bounds = getElementBounds({ element: still, canvasSize: canvas, localTime, includeCompound: true, textContext });
	if (!bounds?.width || !bounds.height) throw new Error(`${nameOf(clip)} has no picture to place by; only clips that show something have one`);
	const size = { width: bounds.width, height: bounds.height };
	return { ...size, shown: size, middle: { x: bounds.cx - canvas.width / 2, y: bounds.cy - canvas.height / 2 } };
}

/** A point of the picture (fractions) from the clip's place, at scale 1. */
const fromPlace = ({ x, y }: Point, { width, height, middle }: Size & { middle: Point }): Point => ({ x: middle.x + (x - 0.5) * width, y: middle.y + (y - 0.5) * height });
const reach = (pose: Pose, at: Point, space: boolean): Pose => placed(pose, { ...STILL, ...at }, space);

/** The clip with a number of its place changed: what it is without keyframes, and each of them. */
function changed(clip: TimelineElement, path: string, { plus = 0, times = 1 }: { plus?: number; times?: number }): TimelineElement {
	const by = path.startsWith("transform.scale") ? 1e6 : 1e4;
	const map = (value: number) => Math.round((value * times + plus) * by) / by + 0;
	const own = Number(clip.params[path] ?? (path.startsWith("transform.scale") ? 1 : 0));
	return {
		...clip, params: { ...clip.params, [path]: map(own) },
		animations: mapKeyValues({ animations: clip.animations, propertyPath: path, map, slope: () => times, value: own }),
	} as TimelineElement;
}

/** The moment of a clip (ticks from its start) at which it is largest by its own keyframes: one that pops in is measured whole. */
function largestAt(clip: TimelineElement, localTime: number): number {
	const channel = getChannel({ animations: clip.animations, propertyPath: POSE_PATHS.scaleX });
	const times = channel && isScalarChannel(channel) ? channel.keys.map(({ time }) => Math.max(0, Math.min(time, clip.duration))) : [];
	const size = (time: number) => Math.abs(ownPoseAt(clip, time).scaleX);
	return times.reduce((best, time) => (size(time) > size(best) + 1e-9 ? time : best), localTime);
}

/**
 * The moment (ticks of the timeline) at which the clip is put there, whether both clips show then, and which of
 * `holders` (the pieces of a split clip, or the one it is put on) it follows then, as attach/follow takes it.
 */
export function placeMoment({ clip, holders, at, label }: { clip: TimelineElement; holders: readonly TimelineElement[]; at?: number; label: string }): { time: number; together: boolean; holder?: TimelineElement } {
	const pieces = [...holders].sort((one, other) => one.startTime - other.startTime), last = pieces.at(-1);
	const end = ({ startTime, duration }: TimelineElement) => startTime + duration;
	const first = pieces.find((piece) => end(piece) > clip.startTime) ?? last;
	const from = Math.max(clip.startTime, first?.startTime ?? 0), to = Math.min(end(clip), last ? Math.max(...pieces.map(end)) : Number.POSITIVE_INFINITY);
	const then = (time: number) => ({ time, holder: pieces.findLast(({ startTime }) => startTime <= time) ?? pieces[0] });
	const second = (ticks: number) => Math.round((ticks / TICKS_PER_SECOND) * 100) / 100;
	if (at === undefined) return from < to ? { ...then(from), together: true } : { ...then(clip.startTime), together: false };
	const time = Math.round(at * TICKS_PER_SECOND);
	if (time < from || time > to) throw new Error(`place: at ${at} is not a second at which ${from < to ? `${last ? "both clips show" : "it shows"}; that is from ${second(from)} to ${second(to)}` : "both clips show; they never do"} (${label})`);
	return { ...then(time), together: true };
}

/**
 * The clip, which follows nothing at this moment, moved (and sized) so that its point lies on that of the frame or
 * of `holder`. The caller attaches it.
 */
export function placeClip({ tracks, id, holder, place, time, space, facts }: {
	tracks: SceneTracks; id: string; holder?: TimelineElement; place: Place; time: number; space: boolean; facts: PlaceFacts;
}): SceneTracks {
	const clip = elementsById(tracks).get(id)!, { canvas } = facts;
	if (space && !place.on) throw new Error("in a 3D scene the frame is what the camera sees; name the clip it goes on, such as on: \"photo\"");
	const facing = space ? [clip, ...(holder ? [holder] : [])].find(({ params }) => readPlace3d(params).faceCamera) : undefined;
	if (facing) throw new Error(`${nameOf(facing)} always turns to the camera in its 3D scene, so points of it do not stay where they are; switch that off first (params: {"transform.faceCamera": false})`);
	const localTime = Math.max(0, Math.min(time - clip.startTime, clip.duration));
	const picture = pictureOf(clip, localTime, facts);
	const under = holder && place.on ? { pose: poseAt(holder, tracks, time, space), picture: pictureOf(holder, Math.max(0, Math.min(time - holder.startTime, holder.duration)), facts) } : undefined;
	const target = under ? reach(under.pose, fromPlace(place.point, under.picture), space) : { ...STILL, x: (place.point.x - 0.5) * canvas.width, y: (place.point.y - 0.5) * canvas.height };

	let next = clip;
	const largest = largestAt(clip, localTime);
	if (place.width !== undefined) {
		const across = under ? under.picture.width * Math.abs(under.pose.scaleX) : canvas.width;
		const pixels = place.width <= SHARE_MOST ? place.width * across : place.width;
		const scale = Math.abs(ownPoseAt(clip, largest).scaleX), wanted = pixels / picture.width;
		if (wanted < MIN_TRANSFORM_SCALE) throw new Error(`place: ${Math.round(pixels * 10) / 10} px is too small for it; its smallest is ${Math.ceil(picture.width * MIN_TRANSFORM_SCALE)} px wide`);
		// As much higher as wider, and mirrored if it was.
		for (const path of [POSE_PATHS.scaleX, POSE_PATHS.scaleY]) next = changed(next, path, { times: wanted / Math.max(scale, 1e-9) });
	}
	const size = ownPoseAt(next, largest), there = ownPoseAt(next, localTime);
	const plane = under ? { z: under.pose.z, rotateX: under.pose.rotateX, rotateY: under.pose.rotateY } : {};
	// Its middle goes as far from the target as its point is from its middle, turned and sized as it is.
	const turned: Pose = { ...STILL, rotate: there.rotate, scaleX: size.scaleX, scaleY: size.scaleY, ...(space && { rotateX: plane.rotateX ?? 0, rotateY: plane.rotateY ?? 0 }) };
	const away = reach(turned, fromPlace(place.its, picture), space);
	const wanted: Partial<Pose> = { x: target.x - away.x, y: target.y - away.y, ...(space && { z: target.z - away.z, rotateX: turned.rotateX, rotateY: turned.rotateY }) };
	for (const key of Object.keys(wanted) as ("x" | "y" | "z" | "rotateX" | "rotateY")[]) next = changed(next, POSE_PATHS[key], { plus: wanted[key]! - there[key] });
	return withClips(tracks, (element) => (element.id === id ? next : element));
}

/** Where the clip is once it is placed, read off the timeline as it is drawn, and what the agent should know about it. */
export function placedAt({ tracks, id, holder, place, time, together, space, facts }: {
	tracks: SceneTracks; id: string; holder?: TimelineElement; place: Place; time: number; together: boolean; space: boolean; facts: PlaceFacts;
}): { placed: Placed; warnings: string[] } {
	const clip = elementsById(tracks).get(id)!, { canvas } = facts, label = nameOf(clip);
	const localTime = largestAt(clip, Math.max(0, Math.min(time - clip.startTime, clip.duration)));
	const picture = pictureOf(clip, localTime, facts), { scaleX, scaleY } = ownPoseAt(clip, localTime), pose = { ...poseAt(clip, tracks, time, space), scaleX, scaleY };
	const camera = space ? sceneCameraAt(tracks, time) : undefined;
	const inFrame = (at: Point) => {
		const { x, y, z } = reach(pose, fromPlace(at, picture), space);
		const seen = camera ? project({ camera, canvas }, [x, y, z]) : { x: x + canvas.width / 2, y: y + canvas.height / 2, near: 1 };
		return { x: (seen?.x ?? Number.NaN) / canvas.width, y: (seen?.y ?? Number.NaN) / canvas.height, near: seen?.near ?? 0 };
	};
	const r = (value: number) => Math.round(value * 1e4) / 1e4 + 0;
	const point = inFrame(place.its), corners = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([x, y]) => inFrame({ x, y }));
	const inside = (value: number) => Math.max(0, Math.min(1, value));
	const [left, right, top, bottom] = [Math.min(...corners.map(({ x }) => x)), Math.max(...corners.map(({ x }) => x)), Math.min(...corners.map(({ y }) => y)), Math.max(...corners.map(({ y }) => y))].map(inside);
	const own = (["x", "y", "scaleX", "scaleY", "rotate"] as const).filter((key) => hasKeyframesForPath({ animations: clip.animations, propertyPath: POSE_PATHS[key] }));
	const centred = Math.abs(place.its.x - 0.5) < 1e-9 && Math.abs(place.its.y - 0.5) < 1e-9 && !picture.middle.x && !picture.middle.y;
	const off = own.filter((key) => key === "x" || key === "y" || !centred);
	const warnings: string[] = [];
	if (off.length) warnings.push(`${label} also moves by itself (keyframes of ${off.map((key) => POSE_PATHS[key]).join(", ")}), so it is off the point at other moments`);
	if (!together) warnings.push(`${label} and ${nameOf(holder!)} never show at the same time; check their start and duration`);
	if (point.x < 0 || point.x > 1 || point.y < 0 || point.y > 1) warnings.push(`the point is outside the frame, at ${r(point.x)}, ${r(point.y)}${holder ? `: ${nameOf(holder)} is cut off there` : ""}`);
	if (holder && place.on) {
		const under = pictureOf(holder, 0, facts), at = fromPlace(place.point, under);
		if (Math.abs(at.x) > under.shown.width / 2 + 0.5 || Math.abs(at.y) > under.shown.height / 2 + 0.5) warnings.push(`the point is in a part of ${place.on} that its box crops away`);
		const turn = poseAt(holder, tracks, time, false).rotate - pose.rotate;
		if (Math.abs(turn % 360) > 1) warnings.push(`${place.on} is turned ${r(poseAt(holder, tracks, time, false).rotate)}° and ${label} ${r(pose.rotate)}°; to turn it along: params {"transform.rotate": ${r(poseAt(holder, tracks, time, false).rotate)}}`);
		const layers = [...tracks.overlay, tracks.main], layer = (of: string) => layers.findIndex(({ elements }) => (elements as TimelineElement[]).some((element) => element.id === of));
		if (layer(holder.id) < layer(id)) warnings.push(`${label} lies under ${place.on}, so it is hidden behind it; put it on a track above`);
	}
	return {
		placed: {
			...(place.on !== undefined && { on: place.on }), at: Math.round((time / TICKS_PER_SECOND) * 1000) / 1000, x: r(point.x), y: r(point.y),
			width: Math.round(picture.width * Math.abs(pose.scaleX) * point.near), height: Math.round(picture.height * Math.abs(pose.scaleY) * point.near),
			area: [left, top, right - left, bottom - top].map(r),
		},
		warnings,
	};
}
