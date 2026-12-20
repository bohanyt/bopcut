// A clip attached to another follows its position, rotation and scale, on top of its own. Its own settings
// and keyframes stay as they were: they say where it is while the clip it follows is as it was when they
// were attached (`rest`). So attaching never makes a clip jump, and it shows here how far it was carried.
import type { ElementAnimations } from "@/animation/types";
import { buildTransformFromParams, type Transform } from "@/rendering";
import { resolveTransformAtTime } from "@/rendering/animation-values";
import { place3dAt } from "@/space3d/place-at-time";
import { type Place3d, readPlace3d } from "@/space3d/place";
import type { SceneTracks, TimelineElement } from "@/timeline";
import { placed, type Pose, samePose, transformOf, within } from "./pose";

export interface Attachment {
	/** The clip followed; more than one once it was split: its pieces, each followed while it is shown. */
	to: string[];
	/** Where that clip was when this one was attached. */
	rest: Pose;
	/** For a clip that follows a point in that clip's picture (see point-path.ts): how far it stays from the point, in canvas pixels while that clip is at `rest`. Its position keyframes are the point's way then. */
	offset?: { x: number; y: number };
	/** With `offset`, for a clip that grows with the thing at the point: its width (`transform.scaleX`) while that is as large as when it was picked. Its size keyframes are the thing's size then. */
	size?: number;
	/** With `offset`, for a clip that turns with it: its turn (degrees) while that stands as when it was picked. */
	turn?: number;
}

/** One piece of what is followed, with all that moves it. */
export interface Holder {
	startTime: number;
	duration: number;
	transform: Transform;
	place: Place3d;
	animations: ElementAnimations | undefined;
	follow?: Follow;
}
/** What a clip follows, ready to be read at any moment. */
export interface Follow {
	holders: Holder[];
	rest: Pose;
}

type ById = ReadonlyMap<string, TimelineElement>;
const indexes = new WeakMap<SceneTracks, ById>();

/** A scene's clips by id, kept for as long as its tracks stay the same. */
export function elementsById(tracks: SceneTracks): ById {
	let index = indexes.get(tracks);
	if (!index) indexes.set(tracks, (index = new Map([...tracks.overlay, tracks.main, ...tracks.audio].flatMap((track): [string, TimelineElement][] => track.elements.map((element) => [element.id, element])))));
	return index;
}

/** What a clip follows; undefined for one that is not attached, or whose clip is gone. */
export function followOf(element: TimelineElement, clips: ById | (() => ById), above: readonly string[] = []): Follow | undefined {
	const attachment = element.attachedTo;
	// Attaching in a circle is refused; a project that has one all the same is drawn up to where it closes.
	if (!attachment || above.includes(element.id)) return undefined;
	const byId = typeof clips === "function" ? clips() : clips;
	const path = [...above, element.id];
	const holders = attachment.to.flatMap((id): Holder[] => {
		const clip = path.includes(id) ? undefined : byId.get(id);
		if (!clip) return [];
		const { startTime, duration, params, animations } = clip;
		const follow = followOf(clip, byId, path);
		return [{ startTime, duration, transform: buildTransformFromParams({ params }), place: readPlace3d(params), animations, ...(follow && { follow }) }];
	});
	return holders.length > 0 ? { holders: holders.sort((one, other) => one.startTime - other.startTime), rest: attachment.rest } : undefined;
}

export const poseOf = ({ position, rotate, scaleX, scaleY }: Transform, { z, rotateX, rotateY, faceCamera }: Place3d): Pose =>
	({ x: position.x, y: position.y, z, rotate, rotateX: faceCamera ? 0 : rotateX, rotateY: faceCamera ? 0 : rotateY, scaleX, scaleY });

/** A clip's own pose at a moment of it (ticks from its start): its settings and keyframes, without what it follows. */
export function ownPoseAt({ params, animations }: Pick<TimelineElement, "params" | "animations">, localTime: number): Pose {
	return poseOf(resolveTransformAtTime({ baseTransform: buildTransformFromParams({ params }), animations, localTime }), place3dAt(readPlace3d(params), animations, localTime));
}

/** The clip followed as it is at a moment of the timeline: before its start as it starts, after its end as it ended. */
function holderPoseAt({ holders }: Follow, time: number, space: boolean): Pose {
	const holder = holders.findLast(({ startTime }) => startTime <= time) ?? holders[0];
	const localTime = Math.max(0, Math.min(time - holder.startTime, holder.duration));
	const own = poseOf(
		resolveTransformAtTime({ baseTransform: holder.transform, animations: holder.animations, localTime }),
		place3dAt(holder.place, holder.animations, localTime),
	);
	return carried(own, holder.follow, time, space);
}

/** Where a clip that would be at `own` is, carried by what it follows. `space`: in a 3D scene. */
export function carried(own: Pose, follow: Follow | undefined, time: number, space: boolean): Pose {
	if (!follow) return own;
	const now = holderPoseAt(follow, time, space);
	// Not moved since: exactly its own numbers.
	return samePose(now, follow.rest, space) ? own : placed(now, within(follow.rest, own, space), space);
}

/** The other way round: the own numbers that put a clip at `there` at this moment. */
export function carriedBack(there: Pose, follow: Follow | undefined, time: number, space: boolean): Pose {
	if (!follow) return there;
	const now = holderPoseAt(follow, time, space);
	return samePose(now, follow.rest, space) ? there : placed(follow.rest, within(now, there, space), space);
}

/** Where a clip of this scene is at a moment of the timeline, with what it follows. */
export function poseAt(element: TimelineElement, tracks: SceneTracks, time: number, space: boolean): Pose {
	const localTime = Math.max(0, Math.min(time - element.startTime, element.duration));
	return carried(ownPoseAt(element, localTime), followOf(element, () => elementsById(tracks)), time, space);
}

/** As `carried`, for a clip as it is drawn: a card that faces the camera only takes the turn about its own axis. */
export function shownPose(own: Pose, follow: Follow | undefined, time: number, space: boolean, faceCamera: boolean): Pose {
	const pose = carried(own, follow, time, space);
	if (!space || !faceCamera || pose === own) return pose;
	const { rotate, scaleX, scaleY } = carried(own, follow, time, false);
	return { ...pose, rotate, scaleX, scaleY, rotateX: own.rotateX, rotateY: own.rotateY };
}

/** A resolved transform (and its place in a 3D scene) carried along: as drawn, before shake and presets. */
export function carryTransform<P extends Place3d | undefined>({ transform, place, follow, time }: {
	transform: Transform; place: P; follow: Follow | undefined; time: number;
}): { transform: Transform; place: P } {
	if (!follow) return { transform, place };
	const own = poseOf(transform, place ?? FLAT);
	const pose = shownPose(own, follow, time, place !== undefined, !!place?.faceCamera);
	if (pose === own) return { transform, place };
	if (!place) return { transform: transformOf(pose), place };
	const { z, rotateX, rotateY } = pose;
	return { transform: transformOf(pose), place: { ...place, z, ...(!place.faceCamera && { rotateX, rotateY }) } };
}
const FLAT: Place3d = { z: 0, rotateX: 0, rotateY: 0, faceCamera: false };

/** What a copy of an attached clip follows: the copies of what it followed, or the same clip where that is not copied. */
export function attachmentOfCopy({ attachedTo }: Pick<TimelineElement, "attachedTo">, copyOf: (id: string) => string | undefined): { attachedTo?: Attachment } {
	if (!attachedTo) return {};
	const copied = attachedTo.to.flatMap((id) => copyOf(id) ?? []);
	return { attachedTo: copied.length > 0 ? { ...attachedTo, to: copied } : attachedTo };
}

/** Every clip `id` follows, near and far. */
export function holdersAbove(id: string, clips: ById): Set<string> {
	const above = new Set<string>();
	const waiting = [id];
	while (waiting.length > 0) {
		const clip = clips.get(waiting.pop()!);
		for (const holder of clip?.attachedTo?.to ?? []) if (!above.has(holder)) { above.add(holder); waiting.push(holder); }
	}
	return above;
}

/** Of clips moved together, those that do not already move because another of them does. */
export function withoutCarried<T extends { elementId: string }>(refs: readonly T[], tracks: SceneTracks): T[] {
	if (refs.length < 2) return [...refs];
	const clips = elementsById(tracks);
	const moved = new Set(refs.map(({ elementId }) => elementId));
	return refs.filter(({ elementId }) => ![...holdersAbove(elementId, clips)].some((holder) => moved.has(holder)));
}
