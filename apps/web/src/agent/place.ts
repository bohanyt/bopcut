// `place` on an agent's clip: a point of its picture lands on a point of the frame, or of another clip's picture,
// this wide. On another clip it is attached to it as well, so it stays on the point however that one is moved,
// zoomed or turned (see attach/follow). Points are fractions of the file's whole picture, as look_at_media shows
// them with `grid`; crop, flip, turn, size and fit are worked out here. Two points on two others give its size and
// turn as well, and `fill` covers the whole frame with a photo or a video.
import { getChannel, hasKeyframesForPath } from "@/animation";
import { isScalarChannel } from "@/animation/interpolation";
import { mapKeyValues } from "@/animation/map-key-values";
import { MIN_TRANSFORM_SCALE } from "@/animation/transform";
import { elementsById, ownPoseAt, poseAt } from "@/attach/follow";
import { withClips } from "@/attach/links";
import { placed, type Pose, POSE_PATHS } from "@/attach/pose";
import { ZOOM_EFFECT } from "@/effects/definitions/looks";
import { shownMediaSize } from "@/media/picture-box";
import { getElementBounds } from "@/preview/element-bounds";
import { readPlace3d } from "@/space3d/place";
import { sceneCameraAt } from "@/space3d/scene-objects";
import { project } from "@/space3d/sight";
import type { SceneTracks, TimelineElement } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";
import { isFraction } from "./seen-point";
import { isPair } from "./stale";

type Point = { x: number; y: number };
type Size = { width: number; height: number };
/** A point in fractions of a picture, from its top left: `{x, y}` or `[x, y]`. */
export type AgentPoint = Point | [number, number];
export type AgentPlace = {
	/** The picture covers the whole frame, with `point` of its own picture (its middle by default) as near the middle as goes without a bar. */
	fill?: true;
	/** The clip of the same timeline (agent_id or id) it is put on, which it then follows; left out: the frame. */
	on?: string;
	/** Where it goes, in the whole picture of `on` or in the frame. Two points, with two in `its`: size and turn come from them. */
	point?: AgentPoint | [AgentPoint, AgentPoint];
	/** Its own point that lands there, in its whole picture; its middle by default. */
	its?: AgentPoint | [AgentPoint, AgentPoint];
	/** How wide its whole picture gets: up to 5, times the width of that of `on` (or of the frame); from 10, canvas pixels. */
	width?: number;
	/** The second of the timeline at which it lies there; by default the first at which both show. */
	at?: number;
};
type Pair = [Point, Point];
/** `pair`: the two points of each side, which `point` and `its` are the middles of. */
type Place = { fill?: true; on?: string; point: Point; its: Point; pair?: { point: Pair; its: Pair }; width?: number; at?: number };

/** What is known beside the timeline: how large pictures are. */
export type PlaceFacts = { canvas: Size; sizeOf?: (mediaId: string) => Size | undefined; isModel?: (mediaId: string) => boolean; /** What measures text; by default the browser's. */ textContext?: CanvasRenderingContext2D };
/** Where it landed: its point in fractions of the frame, how large its whole picture is there (canvas pixels), and the part of the frame that takes, [x, y, width, height]. `rotate`: its turn, when two points gave it. `zoomIn`: the op that zooms in slowly on the point of a picture that fills the frame. */
export type Placed = { on?: string; at: number; x: number; y: number; width: number; height: number; rotate?: number; area: number[]; zoomIn?: object };

const FORM = '{"on": "photo", "point": {"x": 0.6, "y": 0.3}, "its": {"x": 0.5, "y": 0.6}, "width": 0.25}';
const PAIRS = '{"on": "photo", "point": [[0.62, 0.3], [0.72, 0.31]], "its": [[0.4, 0.5], [0.6, 0.5]]}';
const KEYS = ["on", "point", "its", "width", "at"];
const SHARE_MOST = 5, PIXELS_LEAST = 10;
/** Two points nearer to each other than this share of the picture say nothing about size or turn. */
const APART_LEAST = 0.01;
/** A clip smaller than this share of its largest size is one that appears or goes, not one that is zoomed. */
const NOTHING = 0.05;
const ZOOM_IN = 120, ZOOM_SECONDS_MOST = 60;

export function parsePlace(value: unknown, label: string): Place {
	const wrong: (why: string) => never = (why) => { throw new Error(`place: ${why} (${label})`); };
	if (!value || typeof value !== "object" || Array.isArray(value)) return wrong(`it is an object such as ${FORM}`);
	const given = value as Record<string, unknown>, unknown = Object.keys(given).filter((key) => !KEYS.includes(key));
	if (given.fill !== undefined) {
		const beside = Object.keys(given).filter((key) => key !== "point" && key !== "fill");
		if (given.fill !== true) return wrong('fill is true: {"fill": true, "point": {"x": 0.6, "y": 0.3}} covers the whole frame');
		if (beside.length) return wrong(`fill covers the whole frame by itself, so leave out ${beside.join(", ")}; only point, a point of its own picture to keep near the middle, goes with it`);
	} else if (unknown.length) return wrong(`no field ${unknown.join(", ")}; it takes on (the clip it goes on; left out, the frame), point, its, width and at, such as ${FORM}, or fill and point`);
	const pointOf = (key: "point" | "its", whose: string, raw: unknown = given[key]): Point => {
		const [x, y] = Array.isArray(raw) && raw.length === 2 ? raw : [(raw as Point | null)?.x, (raw as Point | null)?.y];
		if (!isFraction(x) || !isFraction(y)) return wrong(`${key} is a point of ${whose}, {"x", "y"} in fractions of the whole picture from its top left, 0 to 1${typeof x === "number" && typeof y === "number" ? `; ${x}, ${y} is not: divide pixels by the picture's width and height` : ""}. look_at_media with grid shows them`);
		return { x, y };
	};
	const { on, width, at } = given;
	if (given.fill) return { fill: true, point: { x: 0.5, y: 0.5 }, its: given.point === undefined ? { x: 0.5, y: 0.5 } : pointOf("point", "its own picture") };
	if (on !== undefined && (typeof on !== "string" || !on)) return wrong('on is the agent_id or id of the clip it goes on, such as "photo"');
	if (width !== undefined && !(typeof width === "number" && Number.isFinite(width) && width > 0 && (width <= SHARE_MOST || width >= PIXELS_LEAST))) {
		return wrong(`width is how wide its whole picture gets: a share of the width of ${on ?? "the frame"}, such as 0.25, or pixels, such as 300`);
	}
	if (at !== undefined && !(typeof at === "number" && Number.isFinite(at) && at >= 0)) return wrong("at is a second of the timeline, 0 or more");
	const target = on === undefined ? "the frame" : `the picture of ${on}`, rest = { ...(on !== undefined && { on: on as string }), ...(at !== undefined && { at: at as number }) };
	if (isPair(given.point) || isPair(given.its)) {
		if (!isPair(given.point) || !isPair(given.its)) return wrong(`two points go on two points: give both point and its as two, the same two spots in the same order, such as ${PAIRS}`);
		if (width !== undefined) return wrong("two points give the size already, so leave out width");
		const pair = { point: (given.point as unknown[]).map((raw) => pointOf("point", target, raw)) as Pair, its: (given.its as unknown[]).map((raw) => pointOf("its", "its own picture", raw)) as Pair };
		for (const key of ["point", "its"] as const) {
			const [one, other] = pair[key];
			if (Math.hypot(one.x - other.x, one.y - other.y) < APART_LEAST) return wrong(`the two points of ${key} are the same spot, so they give no size or turn; take two that are apart, such as both eyes, or one point and width`);
		}
		const middle = ([one, other]: Pair): Point => ({ x: (one.x + other.x) / 2, y: (one.y + other.y) / 2 });
		return { ...rest, point: middle(pair.point), its: middle(pair.its), pair };
	}
	return {
		...rest, point: pointOf("point", target), its: given.its === undefined ? { x: 0.5, y: 0.5 } : pointOf("its", "its own picture"),
		...(width !== undefined && { width: width as number }),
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

/** The times of a clip's own size keys, across and down, in order. */
const sizeTimes = (clip: TimelineElement): number[] => [...new Set([POSE_PATHS.scaleX, POSE_PATHS.scaleY].flatMap((propertyPath) => {
	const channel = getChannel({ animations: clip.animations, propertyPath });
	return channel && isScalarChannel(channel) ? channel.keys.map(({ time }) => Math.max(0, Math.min(time, clip.duration))) : [];
}))].sort((one, other) => one - other);

/** The moment of a clip (ticks from its start) at which it is largest by its own keyframes: one that pops in is measured whole. */
function largestAt(clip: TimelineElement, localTime: number): number {
	const size = (time: number) => { const { scaleX, scaleY } = ownPoseAt(clip, time); return Math.abs(scaleX * scaleY); };
	return sizeTimes(clip).reduce((best, time) => (size(time) > size(best) + 1e-9 ? time : best), localTime);
}

/** Whether a clip is there at a moment, not appearing from nothing or going to nothing: a zoom, however far, is there all the time. */
function isThere(clip: TimelineElement): (pose: Pose) => boolean {
	const poses = [0, ...sizeTimes(clip)].map((time) => ownPoseAt(clip, time));
	const [x, y] = [Math.max(...poses.map(({ scaleX }) => Math.abs(scaleX))), Math.max(...poses.map(({ scaleY }) => Math.abs(scaleY)))];
	return ({ scaleX, scaleY }) => Math.abs(scaleX) > x * NOTHING && Math.abs(scaleY) > y * NOTHING;
}

/** The moment by which a clip that fills the frame is measured: this one, unless there is nothing of it yet. */
const filledAt = (clip: TimelineElement, localTime: number): number => (isThere(clip)(ownPoseAt(clip, localTime)) ? localTime : largestAt(clip, localTime));

/**
 * What `params` beside a `place` that sets the size say of a mirrored clip. A scale given for one side alone is only a
 * direction there, -1 or 1: as a size it would leave the other side as it was, and squash the picture. Its size keys turn along.
 */
export function mirroredBy(clip: TimelineElement, params: Record<string, unknown>): { clip: TimelineElement; params: Record<string, unknown> } {
	const given = [POSE_PATHS.scaleX, POSE_PATHS.scaleY].filter((path) => typeof params[path] === "number");
	const { scaleX, scaleY } = ownPoseAt(clip, largestAt(clip, 0)), rest = { ...params };
	const next = given.reduce<TimelineElement>((turned, path) => ((Number(params[path]) < 0) === ((path === POSE_PATHS.scaleX ? scaleX : scaleY) < 0) ? turned : changed(turned, path, { times: -1 })), clip);
	if (given.length === 1) delete rest[given[0]];
	return { clip: next, params: rest };
}

/**
 * Clips that follow another one from a track above a zoom (an adjustment layer) that lies over that one: it grows, and
 * they do not grow with it. With `id`: only that clip, or only that zoom.
 */
export function leftByZooms(tracks: SceneTracks, id: string): string[] {
	const layers = [...tracks.overlay, tracks.main].map(({ elements }) => elements as TimelineElement[]);
	const layerOf = (of: string) => layers.findIndex((elements) => elements.some((element) => element.id === of));
	const zooms = layers.flatMap((elements, layer) => elements.flatMap((element) => (element.type === "effect" && element.effectType === ZOOM_EFFECT ? [{ element, layer }] : [])));
	return !zooms.length ? [] : layers.flatMap((elements, layer) => elements.flatMap((clip) => {
		const [to] = clip.attachedTo?.to ?? [], under = to ? layerOf(to) : -1;
		const over = zooms.find((zoom) => (zoom.element.id === id || clip.id === id) && zoom.layer > layer && zoom.layer < under
			&& zoom.element.startTime < clip.startTime + clip.duration && clip.startTime < zoom.element.startTime + zoom.element.duration);
		if (!over) return [];
		const holder = nameOf(layers[under].find((element) => element.id === to)!), label = nameOf(clip);
		return [`a zoom lies between ${label} and ${holder}, so ${holder} grows and ${label} does not; put ${label} on a track under the zoom (a new one, index: ${over.layer + 1})`];
	}));
}

/** How large a clip is by its own settings at each of its size keys, and at 20 moments between two at which it is there. */
function sizesOf(clip: TimelineElement, localTime: number): { pose: Pose; there: boolean }[] {
	const keys = sizeTimes(clip), times = keys.length ? keys : [localTime], isHere = isThere(clip), there = times.map((time) => isHere(ownPoseAt(clip, time)));
	return times.flatMap((time, i) => {
		const steps = there[i] && there[i + 1] ? 20 : 1;
		return Array.from({ length: steps }, (_, step) => ({ pose: ownPoseAt(clip, time + (steps > 1 ? ((times[i + 1] - time) * step) / steps : 0)), there: there[i] }));
	});
}

const radians = (degrees: number) => (degrees * Math.PI) / 180;
const turnedBy = ({ x, y }: Point, degrees: number): Point => {
	const [cos, sin] = [Math.cos(radians(degrees)), Math.sin(radians(degrees))];
	return { x: x * cos - y * sin, y: x * sin + y * cos };
};
/** Half the room the frame takes along the sides of a picture that is turned. */
const halfFrame = ({ width, height }: Size, degrees: number): Point => {
	const [cos, sin] = [Math.abs(Math.cos(radians(degrees))), Math.abs(Math.sin(radians(degrees)))];
	return { x: (width * cos + height * sin) / 2, y: (width * sin + height * cos) / 2 };
};
/** Half of what is seen of a picture at a size: a cropping box hides the rest. */
const halfSeen = ({ width, height, shown }: Size & { shown: Size }, { scaleX, scaleY }: Pose): Point => ({ x: (Math.min(width, shown.width) * Math.abs(scaleX)) / 2, y: (Math.min(height, shown.height) * Math.abs(scaleY)) / 2 });

/** The clip as large as it must be to cover the frame all the time, its point as near the middle as goes without a bar. */
function filled({ clip, point, localTime, facts }: { clip: TimelineElement; point: Point; localTime: number; facts: PlaceFacts }): TimelineElement {
	const { canvas } = facts, label = nameOf(clip);
	if (clip.type !== "image" && clip.type !== "video") throw new Error(`fill covers the frame with a photo or a video; ${label} is neither`);
	const moving = (["x", "y", "rotate"] as const).map((key) => POSE_PATHS[key]).filter((propertyPath) => hasKeyframesForPath({ animations: clip.animations, propertyPath }));
	if (moving.length) throw new Error(`fill: ${label} has keyframes of ${moving.join(", ")}, which move the frame off it; send fill without them, or remove them first (keyframes: [], keyframesMode: "replace")`);
	const picture = pictureOf(clip, localTime, facts), there = ownPoseAt(clip, filledAt(clip, localTime)), need = halfFrame(canvas, there.rotate);
	// One that pops in from nothing covers the frame once it is there.
	const sizes = sizesOf(clip, localTime).flatMap(({ pose, there: isHere }) => (isHere ? [halfSeen(picture, pose)] : []));
	if (!sizes.length || sizes.some(({ x, y }) => !(x > 1e-6 && y > 1e-6))) throw new Error(`fill: ${label} is shrunk to nothing; set its transform.scaleX and transform.scaleY to 1 first`);
	// A hair more than just enough, so that rounding leaves no line at the edge.
	const times = Math.max(...sizes.map(({ x, y }) => Math.max(need.x / x, need.y / y))) * (1 + 3e-6);
	const within = (value: number, room: number) => Math.max(-Math.max(0, room), Math.min(Math.max(0, room), value));
	const off = turnedBy({
		x: within((point.x - 0.5) * picture.width * there.scaleX * times, Math.min(...sizes.map(({ x }) => x * times)) - need.x),
		y: within((point.y - 0.5) * picture.height * there.scaleY * times, Math.min(...sizes.map(({ y }) => y * times)) - need.y),
	}, there.rotate);
	const sized = [POSE_PATHS.scaleX, POSE_PATHS.scaleY].reduce<TimelineElement>((next, path) => changed(next, path, { times }), clip);
	return changed(changed(sized, POSE_PATHS.x, { plus: -off.x - there.x }), POSE_PATHS.y, { plus: -off.y - there.y });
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
	if (place.fill && (space || holder)) throw new Error(space ? "fill: in a 3D scene the camera decides what fills the frame; move the camera nearer, or make the photo larger with params" : `fill: ${nameOf(clip)} follows ${nameOf(holder!)}, which would move it off the frame; send attachTo: null with it`);
	if (space && !place.on) throw new Error("in a 3D scene the frame is what the camera sees; name the clip it goes on, such as on: \"photo\"");
	const facing = space ? [clip, ...(holder ? [holder] : [])].find(({ params }) => readPlace3d(params).faceCamera) : undefined;
	if (facing) throw new Error(`${nameOf(facing)} always turns to the camera in its 3D scene, so points of it do not stay where they are; switch that off first (params: {"transform.faceCamera": false})`);
	const localTime = Math.max(0, Math.min(time - clip.startTime, clip.duration));
	if (place.fill) {
		const next = filled({ clip, point: place.its, localTime, facts });
		return withClips(tracks, (element) => (element.id === id ? next : element));
	}
	const picture = pictureOf(clip, localTime, facts);
	const under = holder && place.on ? { pose: poseAt(holder, tracks, time, space), picture: pictureOf(holder, Math.max(0, Math.min(time - holder.startTime, holder.duration)), facts) } : undefined;
	const target = under ? reach(under.pose, fromPlace(place.point, under.picture), space) : { ...STILL, x: (place.point.x - 0.5) * canvas.width, y: (place.point.y - 0.5) * canvas.height };

	let next = clip;
	const largest = largestAt(clip, localTime);
	if (place.pair) {
		// From one point to the other: how far and which way it is on each side gives the size and the turn.
		const way = ([one, other]: Pair, { width, height }: Size, { scaleX, scaleY }: { scaleX: number; scaleY: number }): Point => ({ x: (other.x - one.x) * width * scaleX, y: (other.y - one.y) * height * scaleY });
		const to = turnedBy(way(place.pair.point, under?.picture ?? canvas, under?.pose ?? STILL), under?.pose.rotate ?? 0);
		const own = ownPoseAt(clip, largest), from = way(place.pair.its, picture, own), times = Math.hypot(to.x, to.y) / Math.max(Math.hypot(from.x, from.y), 1e-9);
		if (Math.min(Math.abs(own.scaleX), Math.abs(own.scaleY)) * times < MIN_TRANSFORM_SCALE) throw new Error("place: the two points it goes on are too near to each other for it; its smallest size is larger than that");
		for (const path of [POSE_PATHS.scaleX, POSE_PATHS.scaleY]) next = changed(next, path, { times });
		const turn = ((Math.atan2(to.y, to.x) - Math.atan2(from.y, from.x)) * 180) / Math.PI;
		next = changed(next, POSE_PATHS.rotate, { plus: turn - 360 * Math.round(turn / 360) - ownPoseAt(clip, localTime).rotate });
	} else if (place.width !== undefined) {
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
	const localTime = (place.fill ? filledAt : largestAt)(clip, Math.max(0, Math.min(time - clip.startTime, clip.duration)));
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
	const centred = !place.pair && Math.abs(place.its.x - 0.5) < 1e-9 && Math.abs(place.its.y - 0.5) < 1e-9 && !picture.middle.x && !picture.middle.y;
	const off = own.filter((key) => key === "x" || key === "y" || !centred);
	const warnings: string[] = [];
	if (off.length && !place.fill) warnings.push(`${label} also moves by itself (keyframes of ${off.map((key) => POSE_PATHS[key]).join(", ")}), so it is off the point at other moments`);
	if (!together) warnings.push(`${label} and ${nameOf(holder!)} never show at the same time; check their start and duration`);
	const outside = point.x < 0 || point.x > 1 || point.y < 0 || point.y > 1;
	if (outside && place.fill) warnings.push(`the point is too near the edge of ${label} to be in the frame without a bar; it is at ${r(point.x)}, ${r(point.y)}`);
	else if (outside) warnings.push(`the point is outside the frame, at ${r(point.x)}, ${r(point.y)}${holder ? `: ${nameOf(holder)} is cut off there` : ""}`);
	if (holder && place.on) {
		const under = pictureOf(holder, 0, facts), at = fromPlace(place.point, under);
		if (Math.abs(at.x) > under.shown.width / 2 + 0.5 || Math.abs(at.y) > under.shown.height / 2 + 0.5) warnings.push(`the point is in a part of ${place.on} that its box crops away`);
		const turn = poseAt(holder, tracks, time, false).rotate - pose.rotate;
		if (place.pair) {
			const against = Math.round(Math.abs(turn - 360 * Math.round(turn / 360)));
			if (against > 120) warnings.push(`${label} stands turned by ${against}° against ${place.on}: are the two points in the same order on both? If it should be mirrored instead, send the same place again with params {"transform.scaleX": -1} in the op`);
		} else if (Math.abs(turn % 360) > 1) warnings.push(`${place.on} is turned ${r(poseAt(holder, tracks, time, false).rotate)}° and ${label} ${r(pose.rotate)}°; to turn it along: params {"transform.rotate": ${r(poseAt(holder, tracks, time, false).rotate)}}`);
		const layers = [...tracks.overlay, tracks.main], layer = (of: string) => layers.findIndex(({ elements }) => (elements as TimelineElement[]).some((element) => element.id === of));
		if (layer(holder.id) < layer(id)) warnings.push(`${label} lies under ${place.on}, so it is hidden behind it; put it on a track above`);
		warnings.push(...leftByZooms(tracks, id));
	}
	let zoomIn: object | undefined;
	if (place.fill) {
		const need = halfFrame(canvas, pose.rotate), seen = pictureOf(clip, localTime, facts);
		if (sizesOf(clip, localTime).some((size) => { const { x, y } = halfSeen(seen, size.pose); return x < need.x - 0.01 || y < need.y - 0.01; })) warnings.push(`${label} is smaller at some moments by its own keyframes, so the frame is not covered then`);
		if ((clip as { masks?: unknown[] }).masks?.length) warnings.push(`${label} has a mask, so the frame stays empty where that hides it`);
		const seconds = (ticks: number) => Math.round((ticks / TICKS_PER_SECOND) * 1000) / 1000, percent = (value: number) => Math.round(inside(value) * 1e3) / 10;
		zoomIn = {
			op: "add", track: { name: "Zoom", type: "effect" },
			element: { name: "Zoom", effect: ZOOM_EFFECT, effectParams: { amount: ZOOM_IN, centerX: percent(point.x), centerY: percent(point.y), ease: Math.min(ZOOM_SECONDS_MOST, seconds(clip.duration)) }, start: seconds(clip.startTime), duration: seconds(clip.duration) },
		};
	}
	return {
		placed: {
			...(place.on !== undefined && { on: place.on }), at: Math.round((time / TICKS_PER_SECOND) * 1000) / 1000, x: r(point.x), y: r(point.y),
			width: Math.round(picture.width * Math.abs(pose.scaleX) * point.near), height: Math.round(picture.height * Math.abs(pose.scaleY) * point.near),
			...(place.pair && { rotate: r(pose.rotate) }), area: [left, top, right - left, bottom - top].map(r), ...(zoomIn && { zoomIn }),
		},
		warnings,
	};
}
